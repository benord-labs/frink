import log from 'electron-log';
import type { TalkAsk, TalkProblem } from '../../../../shared/types/talk';
import type { TrayTarget } from '../../../../shared/types/tray';
import type { GatheredRow, OpenTab } from '../gather';
import { type Acts, createActs, type Held } from './acts';
import type { Brain, BrainEvents, BrainProblem } from './brain';
import { type ChatSources, createTalkChats, inert } from './chats';
import { type LineEffect, type LineHost, openLine } from './line';
import type { Hands } from './live/hands';
import { createTeller, type NewsSources, watchNews } from './news';
import type { ToolDeps } from './tools';
import type { TurnEvent } from './turn';
import { isOneOf } from './words';

const PROBLEMS: Record<BrainProblem, TalkProblem> = {
  login: { text: 'Your Claude login has expired. Sign in again to talk.', fix: 'accounts' },
  limit: {
    text: 'Your Claude login has reached its limit. You can still answer from the brief.',
    fix: 'brief',
  },
  offline: { text: 'Frink could not reach Claude. Try again.', fix: 'retry' },
};
export type ConversationDeps = LineHost & {
  openBrain: (events: BrainEvents, tools: Omit<ToolDeps, 'guard'>) => Brain;
  chats: ChatSources;
  hands: Hands;
  /** Messages on their way, which may be from the conversation before. */
  held: Held;
  news: NewsSources;
  rowOfTab: (tab: OpenTab) => Promise<GatheredRow | null>;
  /** What the person's words say to what waits for a yes; null when they are no answer to it, or
   * nobody could tell. */
  readAnswer: (ask: TalkAsk, said: string) => Promise<boolean | null>;
  /** Shows a chat in Frink's own window. */
  open: (target: TrayTarget) => void;
  /** Puts the panel away: the person is done. */
  hide: () => void;
  notify: (title: string, body: string) => void;
};

/** One message to Claude: the chats when they changed, what it missed, and the person's words. */
function messageOf(chats: string | null, since: string[], said: string): string {
  const parts = [
    chats && `<chats>\n${chats}\n</chats>`,
    since.length > 0 && `<since>\n${inert(since.join('\n'))}\n</since>`,
    `<person>${said}</person>`,
  ];
  return parts.filter(Boolean).join('\n');
}

const LET_GO: Record<TalkAsk['kind'], string> = {
  send: 'Okay, not sent.',
  start: 'Okay, not started.',
  stop: 'Okay, it carries on.',
};

function onStepFailed(error: Error) {
  log.warn('[talk] A confirmed step failed:', error);
  return { told: '', reason: 'Something went wrong. Try again.' };
}

function onNotRead(error: Error) {
  log.warn('[talk] An answer was not read:', error);
  return null;
}

type Tell = { claude: (note: string) => void; person: (text: string) => void };

/** Carries out the open ask, or lets it go, then reads out the next one. */
async function answerAsk(
  acts: Acts,
  { yes, lapsed }: { yes: boolean | null; lapsed: boolean },
  tell: Tell,
): Promise<void> {
  const asked = acts.asking();
  // Words that are no answer pass over everything that waits for one.
  const none = yes === null ? 'nothing that waits for one was done' : `${asked?.chat} got nothing`;
  if (asked && !yes) tell.claude(`They did not say yes, so ${none}.`);
  const outcome = await acts.confirm(yes).catch(onStepFailed);
  if (outcome) {
    tell.claude(outcome.told);
    tell.person(outcome.reason ?? 'Okay.');
  } else if (asked && (yes === false || lapsed)) tell.person(LET_GO[asked.kind]);
  acts.askNext();
}

const tookBack = (chats: string[]) =>
  `They took back the message to ${chats.join(' and to ')}. It was not sent.`;

const cutOff = (heard: string) =>
  `Frink was cut off ${heard ? `after saying: ${heard}` : 'before it was heard, so they missed your last answer.'}`;

function takeBack(acts: Acts, tell: Tell): void {
  const from = acts.takeBack();
  const isLate = from.length === 0;
  tell.claude(isLate ? 'They tried to take a message back, too late.' : tookBack(from));
  tell.person(isLate ? 'Too late, it has gone.' : 'Taken back.');
}

/** What Claude has not been told yet. A note is let go only once Claude has begun to answer the
 * words it went with, since those may be replaced before it hears them. */
function createNotes() {
  let notes: string[] = [];
  let given = 0;
  return {
    add: (note: string): void => void notes.push(note),
    give(): string[] {
      given = notes.length;
      return [...notes];
    },
    taken(): void {
      notes = notes.slice(given);
      given = 0;
    },
  };
}

/** One spoken conversation, from the panel opening to the last word. */
export function openConversation(deps: ConversationDeps) {
  const notes = createNotes();
  const line = openLine(deps, {
    run,
    onSpeech: refresh,
    isOption: (text) => chats.waiting().some(({ row }) => isOneOf(text, row?.options ?? [])),
    onCutOff: (heard) => notes.add(cutOff(heard)),
    // What is still held is sent all the same.
    onClose() {
      stopNews();
      brain.close();
    },
    extras: () => ({ ask: acts.asking(), lines: acts.lines() }),
  });
  const { dispatch, publish, turn, stop } = line;
  const tell: Tell = {
    claude: notes.add,
    person: (text) => dispatch({ kind: 'line', text }),
  };
  const chats = createTalkChats(deps.chats);
  const acts: Acts = createActs({
    ...deps,
    chats,
    changed() {
      dispatch({ kind: 'held', held: acts.isHeld() });
      // A panel left open on a problem still shows what becomes of a message.
      if (line.isClosed()) publish();
    },
    asked: (ask, question) => dispatch({ kind: 'ask', ask, question }),
    notSent(chat, reason) {
      if (line.isClosed()) return deps.notify(`Not sent to ${chat}`, reason);
      notes.add(`A message to ${chat} was not sent: ${reason}`);
      teller.addLine(`${chat} did not get that. ${reason}`);
    },
    // A person still speaking, or not answered yet, may be taking it back.
    mayLeave: () =>
      line.isClosed() || (!turn().person && !turn().reading && turn().brain === 'idle'),
  });
  /** Claude has begun to answer, so it has heard what it was told. */
  const onAnswer = (event: TurnEvent) => {
    notes.taken();
    dispatch(event);
  };
  const brain = deps.openBrain(
    {
      sentence: (text) => onAnswer({ kind: 'sentence', text }),
      replied: () => onAnswer({ kind: 'replied' }),
      problem: (kind) => stop(PROBLEMS[kind]),
    },
    { chats, acts, using: (doing, acted) => onAnswer({ kind: 'tool', doing, acted }) },
  );

  const teller = createTeller({
    chats,
    rowOfTab: deps.rowOfTab,
    waitOf: deps.news.waitOf,
    isQuiet: () => turn().phase === 'listening' && !turn().person,
    isAsking: (id) => deps.news.live().questions.some(({ subChatId }) => subChatId === id),
    dispatch,
    onTold: (told) => notes.add(`Frink told them: ${told}`),
  });

  function run(effect: LineEffect): void {
    switch (effect.kind) {
      case 'think':
        return think(effect);
      case 'drop':
        acts.moveOn();
        return brain.interrupt();
      case 'takeBack':
        return takeBack(acts, tell);
      case 'answer':
        return void answerAsk(acts, effect, tell);
      case 'readAnswer':
        return void readAnswer(effect.text);
      case 'tellNews':
        return void teller.tell();
      case 'end':
        return deps.hide();
    }
  }

  /** Reads it against what would really be done, not against how it was put to them. */
  async function readAnswer(text: string): Promise<void> {
    const ask = acts.asking();
    const yes = ask && (await deps.readAnswer(ask, text).catch(onNotRead));
    // Answered on the panel meanwhile, so this is not about what is asked now.
    if (acts.asking()?.id === ask?.id) dispatch({ kind: 'read', text, yes });
  }

  function think({ text, unsure }: { text: string; unsure: boolean }): void {
    acts.heard(text, unsure);
    brain.ask(async (isFresh) => messageOf(await chats.text(isFresh), notes.give(), text));
  }

  // Read as they begin to speak, so the list is fresh by the time they have finished.
  function refresh(): void {
    chats.refresh().catch((error: Error) => log.warn('[talk] Chats not read:', error));
  }

  const stopNews = watchNews(deps.news, teller.add);
  brain.warm();
  dispatch({ kind: 'held', held: acts.isHeld() });
  refresh();
  line.listen();

  return {
    ...line.window,
    state: line.state,
    close: line.close,
    stop,
    undo(lineId: string): void {
      const from = acts.undo(lineId);
      if (from) notes.add(tookBack([from]));
    },
    confirm(askId: TalkAsk['id'], yes: boolean): void {
      if (acts.asking()?.id !== askId) return;
      dispatch({ kind: 'settled' });
      void answerAsk(acts, { yes, lapsed: false }, tell);
    },
  };
}

export type Conversation = ReturnType<typeof openConversation>;
