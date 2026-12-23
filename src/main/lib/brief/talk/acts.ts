import { randomUUID } from 'node:crypto';
import { BRIEF_UNDO_MS, type BriefReplyKey } from '../../../../shared/types/brief';
import type { TalkAsk, TalkLine } from '../../../../shared/types/talk';
import type { TrayTarget } from '../../../../shared/types/tray';
import { MobileApiError } from '../../mobile/domain/errors';
import { clip } from '../asks';
import { createBriefAnswers, sameKey } from '../answer';
import type { GatheredRow, OpenTab } from '../gather';
import { nameOf, type TalkChat, type TalkChats } from './chats';
import type { Hands } from './live/hands';
import { clausesOf, isOrdered } from './words';

const MAX_LINES = 4;
/** The most of a chat's question that is read out. */
const ASKED_CHARS = 200;

/** Where a held message goes once its undo time is over. */
type To =
  | { kind: 'answer'; entry: GatheredRow }
  | { kind: 'message'; tab: OpenTab }
  | { kind: 'start'; projectId: string };
/** `key`: one message can wait for each. */
type Destination = { name: string; target: TrayTarget | null; key: string; to: To };
type TalkEntry = { row: { chat: string; reply: BriefReplyKey | null }; to: To };

/** What came of an act: the words for Claude, and why it was refused, if it was. */
type Outcome = { told: string; reason: string | null };
const MOVED_ON: Outcome = { told: 'Not done: the person has moved on.', reason: null };
type Ask = TalkAsk & { question: string; act: () => Promise<Outcome> };
type Done = TalkLine & { at: number };

/** What a conversation does about the messages on their way. */
type HeldEvents = {
  /** What is held, sent or asked has changed. */
  changed: () => void;
  notSent: (chat: string, reason: string) => void;
  mayLeave: () => boolean;
};

type ActDeps = HeldEvents & {
  chats: TalkChats;
  hands: Hands;
  held: Held;
  open: (target: TrayTarget) => void;
  asked: (ask: TalkAsk['kind'], question: string) => void;
};

/** The question a chat was listed with. One stopped at its limit is listed by that instead. */
const askedBy = ({ row }: TalkChat) => (row?.kind === 'review' ? null : (row?.reply ?? null));
const asSentence = (text: string) => (/[.!?…]$/.test(text) ? text : `${text}.`);

/** Messages on their way, which can still be taken back, and what else was done. Outlives a
 * conversation, since a message still goes after the one it was said in has ended. */
export function createHeld(hands: Pick<Hands, 'answer' | 'message' | 'start'>) {
  let events: HeldEvents | null = null;
  let done: Done[] = [];
  /** Settled before this conversation began, so not its to show. */
  let past: string[] = [];
  const changed = () => events?.changed();
  const kept = new Map<string, { target: TrayTarget | null; asked: string | null }>();
  const answers = createBriefAnswers<TalkEntry>({
    // Each act has made its checks before its message is held.
    check: async () => undefined,
    deliver({ to }, text, requestId) {
      if (to.kind === 'answer') return hands.answer(to.entry, text, requestId);
      if (to.kind === 'message') return hands.message(to.tab, text, requestId);
      return hands.start(to.projectId, text, requestId);
    },
    changed,
    notSent: (chat, reason) => events?.notSent(chat, reason),
    mayLeave: () => events?.mayLeave() ?? true,
  });

  /** Something done or refused at once. */
  function note(line: Omit<TalkLine, 'id'>): void {
    done = [...done.slice(1 - MAX_LINES), { ...line, id: randomUUID(), at: Date.now() }];
    changed();
  }

  return {
    note,
    /** The next conversation takes over what has not left yet, and nothing older. */
    follow(next: HeldEvents): void {
      events = next;
      done = [];
      past = answers.list().flatMap(({ id, state }) => (state === 'held' ? [] : id));
    },
    /** Sends once the undo time is over. More for the same chat joins what still waits for it. */
    async hold({ name, target, key, to }: Destination, text: string): Promise<Outcome> {
      const held = answers.list().find((a) => a.rowKey === key && answers.canUndo(a.id));
      const reply = to.kind === 'answer' ? to.entry.row.reply : null;
      const asked = reply && `${reply.messageId} ${reply.textHash}`;
      // Words said before it asked this are no part of the answer.
      const joins = held && kept.get(held.id)?.asked === asked;
      const whole = joins ? `${held.text}\n${text}` : text;
      const answer = await answers.answer(
        { row: { chat: name, reply }, to },
        { rowKey: key, reply, text: whole },
      );
      kept.set(answer.id, { target, asked });
      const { reason } = answer;
      if (reason) return { told: `Not sent to ${name}: ${reason}`, reason };
      const after = joins ? ', after the words that still waited for it' : '';
      const told = `${name} gets this in a few seconds${after}, unless the person takes it back.`;
      if (held && !joins) {
        const old = 'It has moved on since you said this.';
        note({ chat: name, text: held.text, state: 'refused', reason: old, target });
        return { told: `${told} What still waited for it was not sent: it has moved on.`, reason };
      }
      return { told, reason };
    },
    /** Takes back what has not left yet, for one chat tab or for all: the chats it was for. */
    takeBack: (tabId?: string): string[] =>
      answers
        .list()
        .filter(({ rowKey }) => !tabId || rowKey === tabId)
        .flatMap(({ id }) => answers.undo(id)?.chat ?? []),
    /** The chat it was for, or null when it is too late. */
    undo: (id: string): string | null => answers.undo(id)?.chat ?? null,
    /** Until it has arrived, so "undo that" is still about it. */
    isHeld: (): boolean => answers.list().some(({ state }) => state === 'held'),
    lines(): TalkLine[] {
      const own = answers.list().filter(({ id }) => !past.includes(id));
      const sent = own.map((answer): Done => {
        const { id, chat = '', text, state, reason, sendsAt } = answer;
        const target = kept.get(id)?.target ?? null;
        return { id, chat, text, state, reason, target, at: sendsAt - BRIEF_UNDO_MS };
      });
      const all = [...done, ...sent].sort((a, b) => a.at - b.at);
      return all.slice(-MAX_LINES).map(({ at: _at, ...line }) => line);
    },
  };
}

export type Held = ReturnType<typeof createHeld>;

/** What waits for a yes, asked one at a time. */
function createAsks({ asked, changed }: ActDeps) {
  let asks: Ask[] = [];
  /** The question last read out, so that none is read twice. */
  let askedId: string | null = null;

  function askNext(): void {
    const [next] = asks;
    if (!next || next.id === askedId) return;
    askedId = next.id;
    asked(next.kind, next.question);
  }

  return {
    askNext,
    ask(next: Omit<Ask, 'id'>): Outcome {
      asks.push({ ...next, id: randomUUID() });
      askNext();
      changed();
      const told = 'Not done yet. Frink is asking the person for a yes. Say nothing more.';
      return { told, reason: null };
    },
    /** Answers the open ask; null passes it over. Gives back what came of a yes. */
    async confirm(yes: boolean | null): Promise<Outcome | null> {
      const [open, ...rest] = asks;
      // Words that answer nothing pass over everything still to be asked.
      asks = yes === null ? [] : rest;
      changed();
      return open && yes ? open.act() : null;
    },
    asking(): TalkAsk | null {
      const [open] = asks;
      if (!open) return null;
      const { id, kind, chat, text } = open;
      return { id, kind, chat, text };
    },
  };
}

/** Everything Frink does for the person. Only a plain order in their own words goes without a
 * question. Whatever else Claude suggests is read out first and needs a yes. */
export function createActs(deps: ActDeps) {
  const { chats, hands } = deps;
  /** What the person said last. */
  let said = '';
  /** A chat's own words were read since the person last spoke, or it may not have been the person
   * who spoke, so nothing goes without a yes. */
  let tainted = false;
  /** Counts how often the person moved on, for noticing it after a wait. */
  let moment = 0;
  const { note, hold, follow, ...held } = deps.held;
  follow(deps);
  const asks = createAsks(deps);

  const clauses = () => clausesOf(said, [...chats.all().map(nameOf), ...chats.projects()]);
  const isOrderedOf = (kind: 'send' | 'stop', chat: TalkChat, text: string) =>
    !tainted &&
    isOrdered(kind, text, clauses(), {
      who: nameOf(chat),
      others: chats.others(chat),
      known: chats
        .all()
        .filter(({ number }) => number !== chat.number)
        .map(nameOf),
    });

  /** Runs a step that may be refused, and shows the reason where the person can act on it. */
  async function orRefused(
    { name, target }: { name: string; target: TrayTarget | null },
    text: string,
    run: () => Promise<Outcome>,
  ): Promise<Outcome> {
    try {
      return await run();
    } catch (error) {
      if (!(error instanceof MobileApiError)) throw error;
      const reason = error.message;
      note({ chat: name, text, state: 'refused', reason, target });
      return { told: `Not done for ${name}: ${reason} You can offer to open it.`, reason };
    }
  }

  function whereTo(chat: TalkChat, fresh: GatheredRow | null): To {
    if (!chat.tab) throw new MobileApiError(409, 'This one can only be answered in Frink.');
    const listed = askedBy(chat);
    if (listed && !sameKey(fresh?.row.reply, listed))
      throw new MobileApiError(409, 'It has moved on since. Ask again what it needs.');
    return fresh ? { kind: 'answer', entry: fresh } : { kind: 'message', tab: chat.tab };
  }

  async function send(chat: TalkChat, text: string): Promise<Outcome> {
    return orRefused(chat, text, async () => {
      // Judged before the wait below, in which the person may say something else.
      const at = moment;
      const sure = isOrderedOf('send', chat, text);
      const fresh = chat.tab && (await hands.check(chat.tab));
      const to = whereTo(chat, fresh);
      if (at !== moment) return MOVED_ON;
      const { name, target } = chat;
      const act = () => hold({ name, target, key: chat.tab?.id ?? '', to }, text);
      // They must hear a question that was not listed before anything answers it.
      const asked = fresh && !askedBy(chat) ? fresh.row.title : null;
      if (sure && !asked) return act();
      const about = asked ? `${name} asks: ${asSentence(clip(asked, ASKED_CHARS))} ` : '';
      const question = `${about}To ${name}: ${asSentence(text)} Send it?`;
      return asks.ask({ kind: 'send', chat: name, text, question, act });
    });
  }

  async function start(called: string, task: string): Promise<Outcome> {
    const projects = chats.projects();
    const wanted = called.toLowerCase().trim();
    const project = projects.find((one) => one.name.toLowerCase() === wanted);
    if (!project)
      return { told: `No project is called ${called}. Ask which one they mean.`, reason: null };
    const name = `New chat in ${project.name}`;
    return orRefused({ name, target: null }, task, async () => {
      const at = moment;
      const others = projects.filter((one) => one !== project);
      const to = { who: project, others, known: others };
      const sure = !tainted && isOrdered('start', task, clauses(), to);
      await hands.checkProject(project.id);
      if (at !== moment) return MOVED_ON;
      const act = () =>
        hold(
          { name, target: null, key: randomUUID(), to: { kind: 'start', projectId: project.id } },
          task,
        );
      if (sure) return act();
      const question = `New chat in ${project.name}: ${asSentence(task)} Start it?`;
      return asks.ask({ kind: 'start', chat: name, text: task, question, act });
    });
  }

  async function stop(chat: TalkChat): Promise<Outcome> {
    const { tab, name, target } = chat;
    // It would set the chat going again. Like `retract`, this needs no yes.
    const count = tab ? held.takeBack(tab.id).length : 0;
    const outcome = await orRefused(chat, 'Stop', async () => {
      if (!tab) throw new MobileApiError(409, 'This one can only be stopped in Frink.');
      const at = moment;
      const sure = isOrderedOf('stop', chat, '');
      await hands.checkStop(tab);
      if (at !== moment) return MOVED_ON;
      const act = () =>
        orRefused(chat, 'Stop', async () => {
          await hands.stop(tab);
          note({ chat: name, text: 'Stopped', state: 'done', reason: null, target });
          return { told: `${name} is stopped.`, reason: null };
        });
      if (sure) return act();
      const question = `Stop ${name}?`;
      return asks.ask({ kind: 'stop', chat: name, text: 'Stop what it is doing', question, act });
    });
    return count
      ? { ...outcome, told: `${outcome.told} What still waited for it was taken back.` }
      : outcome;
  }

  /** Runs a tool on the chat with this number, giving back the words for Claude. */
  async function withChat(number: number, run: (chat: TalkChat) => string | Promise<string>) {
    const chat = chats.get(number);
    return chat ? run(chat) : 'There is no chat with that number.';
  }
  const toldOf = async (outcome: Promise<Outcome>) => (await outcome).told;

  return {
    ...held,
    /** Drops what is only being checked: Claude's answer no longer counts. */
    moveOn: (): void => void (moment += 1),
    /** Takes back what waits for one chat, or everything: the words for Claude. */
    retract(number?: number): string {
      const tabId = number === undefined ? undefined : chats.get(number)?.tab?.id;
      if (number !== undefined && !tabId) return 'There is no chat with that number.';
      const count = held.takeBack(tabId).length;
      return count
        ? `Taken back: ${count}.`
        : 'Nothing was taken back, because nothing is still waiting.';
    },
    /** The person has said something new. `unsure`: it may have been Frink's own voice. */
    heard(text: string, unsure = false): void {
      said = text;
      moment += 1;
      tainted = unsure;
    },
    read: (number: number) =>
      withChat(number, (chat) => {
        tainted = true;
        return chats.read(chat);
      }),
    send: (number: number, text: string) => withChat(number, (chat) => toldOf(send(chat, text))),
    start: (project: string, task: string) => toldOf(start(project, task)),
    stop: (number: number) => withChat(number, (chat) => toldOf(stop(chat))),
    open: (number: number) =>
      withChat(number, (chat) => {
        deps.open(chat.target);
        return `${chat.name} is open in Frink.`;
      }),
    confirm: asks.confirm,
    askNext: asks.askNext,
    asking: asks.asking,
  };
}

export type Acts = ReturnType<typeof createActs>;
