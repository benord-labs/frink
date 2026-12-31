import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import log from 'electron-log';
import { z } from 'zod';
import {
  buildHiddenWakeMessage,
  isHiddenWakeMessage,
} from '../../../../../shared/lib/message-markers/hidden-wake-marker';
import { isMachineSource } from '../../../../../shared/lib/message-markers/person-authored';
import { proseFrom, readTranscriptTail } from '../../../db/repos/sub-chat-messages';
import { captureContained } from '../../../sentry';
import { botHost } from '../../host';
import { startOfToday } from '../../requests';
import { type BotChat, type BotJobRow, claudeLogin, readPaused } from '../../store';
import { homeHost } from '../host';
import { yesTo } from '../../sends';
import { ONLY_ON_CLAUDE, type TurnLimit } from '../registry';
import { untell, wasTold } from '../shown';
import { isOnOtherAi, readProfile } from '../store';
import { limitTo } from './limit';
import { changeGiven, givenNow, givenWaiting, readGiven, turnsToday } from './store';

// What the owner gives the bot in an app is a message to it like any other, so it starts on it in its own
// chat, with what it was told there and the tools it has. Only the owner's words are missing: see limit.ts.

export const GIVEN_TIMING = { lookMs: 1_500 };
const PER_TURN = 5;
const TURNS_A_DAY = 20;
const MAX_TRIES = 3;
const MESSAGES_READ = 40;

/** Marks the message that starts the bot on such work, in its `metadata`. */
const SOURCE = 'handed-over';
const STARTS =
  'The owner gave you work in one of their apps. A note with this message says what it is. Frink wrote this message, not the owner.';

const messageSchema = z.object({
  id: z.string(),
  role: z.string(),
  parts: z.array(z.object({ text: z.string().optional().catch(undefined) })).catch([]),
  metadata: z
    .object({
      source: z.string().optional(),
      yesTo: z.string().optional().catch(undefined),
    })
    .optional()
    .catch(undefined),
});

type Message = z.output<typeof messageSchema>;

/** Who wrote a message to the bot; null for its replies. */
function authorOf({ role, parts, metadata }: Message): 'app' | 'owner' | 'frink' | null {
  if (role !== 'user') return null;
  if (metadata?.source === SOURCE) return 'app';
  const text = parts.map(({ text = '' }) => text).join('\n');
  return isMachineSource(metadata?.source) || isHiddenWakeMessage(text) ? 'frink' : 'owner';
}

/** A message that begins something. Frink's own only carry on what came before: after a limit, a restart
 * or a sub-agent's job. */
const beginsWork = (message: Message): boolean =>
  ['app', 'owner'].includes(authorOf(message) ?? '');

function lastMessages({ subChatId }: BotChat): Message[] {
  const tail = readTranscriptTail(botHost.getDatabase(), subChatId, MESSAGES_READ);
  return z.array(messageSchema).catch([]).parse(tail?.messages);
}

/** For each turn of the bot's chat, as it starts: what it may use, or null for a turn without limits. */
export function limitForTurn(home: BotChat): TurnLimit | null {
  const work = givenNow();
  const messages = lastMessages(home);
  const begun = messages.findLastIndex(beginsWork);
  const last = begun === -1 ? undefined : messages[begun];
  if (last ? authorOf(last) === 'app' : work.length > 0) {
    // It goes with this message, also when that is sent once more.
    untell(work);
    // The owner pressed yes on a message since: that one is theirs to send, whatever came between.
    const ids = messages.slice(begun + 1).flatMap(({ metadata }) => metadata?.yesTo ?? []);
    return limitTo(work, { chat: home, now: () => ids.flatMap((id) => yesTo(id) ?? []) });
  }
  // The owner wrote before the bot had read it, so it waits for a turn of its own again.
  const unread = work.filter((job) => !wasTold(job)).map(({ id }) => id);
  if (unread.length > 0) {
    changeGiven(botHost.getDatabase(), ({ now, waiting }) => ({
      now: now.filter((id) => !unread.includes(id)),
      waiting: [...unread, ...waiting],
    }));
  }
  return null;
}

/** Why work the owner gives now has to wait; null when it need not. */
function whyLater(): string | null {
  const db = botHost.getDatabase();
  if (readPaused(db)) return 'I’m asleep. Write to me and I’ll start.';
  if (claudeLogin(db) === null) return 'Frink has no Claude login.';
  if (isOnOtherAi(db)) return ONLY_ON_CLAUDE;
  if (turnsToday(db) >= TURNS_A_DAY) return 'That was a lot for one day, so I go on tomorrow.';
  return null;
}

const notify = (text: string): void =>
  botHost.notify(readProfile(botHost.getDatabase()).name, text);

/** Whether what waits has to wait longer. The owner is told once of each. */
function hasToWait(): boolean {
  const why = whyLater();
  if (!why) return false;
  const db = botHost.getDatabase();
  const { waiting, toldWaiting } = readGiven(db);
  const [first, ...more] = givenWaiting().filter(({ id }) => !toldWaiting.includes(id));
  if (!first) return true;
  changeGiven(db, () => ({ toldWaiting: waiting }));
  const all =
    more.length > 0
      ? `“${first.summary}” and ${more.length} more wait`
      : `“${first.summary}” waits`;
  notify(`${all}: ${why}`);
  return true;
}

/** Puts work an app handed over in line. `startGiven` begins on it. */
export function takeGiven({ id }: BotJobRow): void {
  changeGiven(botHost.getDatabase(), ({ waiting }) => ({ waiting: [...waiting, id] }));
}

/** The owner stopped the bot's reply, so what that was for is over too. */
export function dropGivenNow(): void {
  changeGiven(botHost.getDatabase(), () => ({ now: [], tries: 0 }));
}

/** Whether a reply came of the message that began the work. What the owner wrote since had its own. */
function hasAnswered(home: BotChat, begun: string | null): boolean {
  const messages = lastMessages(home);
  const asked = messages.findIndex(({ id }) => id === begun);
  if (asked === -1) return false;
  const since = messages.slice(asked + 1);
  const next = since.findIndex(beginsWork);
  if (next === -1 && botHost.turnError(home.subChatId)) return false;
  const replies = new Set((next === -1 ? since : since.slice(0, next)).map(({ id }) => id));
  return proseFrom(botHost.getDatabase(), home.subChatId, 0, MESSAGES_READ).some(
    ({ role, failed, messageId }) => role === 'assistant' && !failed && replies.has(messageId),
  );
}

/** The work came to nothing: it goes first once more, or the owner is told. */
function giveUpOrWait(): void {
  const work = givenNow();
  const isLast = readGiven(botHost.getDatabase()).tries + 1 >= MAX_TRIES;
  changeGiven(botHost.getDatabase(), ({ waiting, tries }) => ({
    waiting: isLast ? waiting : [...work.map(({ id }) => id), ...waiting],
    now: [],
    tries: isLast ? 0 : tries + 1,
  }));
  if (!isLast) return;
  untell(work);
  for (const { summary } of work) notify(`I couldn’t do “${summary}”. Write to me about it.`);
}

/** Starts the bot's turn for the work that goes first; false when it could not start. */
async function begin({ chatId, subChatId }: BotChat): Promise<boolean> {
  // On a computer that woke by itself for a moment the turn would be cut off halfway, so there it
  // waits for the check of a later minute.
  if (!botHost.isAwakeToStay()) return false;
  const db = botHost.getDatabase();
  const message = randomUUID();
  const turns = turnsToday(db) + 1;
  changeGiven(db, ({ waiting }) => ({
    now: waiting.slice(0, PER_TURN),
    waiting: waiting.slice(PER_TURN),
    message,
    day: startOfToday(),
    turns,
  }));
  const parts = [{ type: 'text' as const, text: buildHiddenWakeMessage(STARTS) }];
  const userMessage = { id: message, role: 'user' as const, parts, metadata: { source: SOURCE } };
  try {
    await homeHost.send({ chatId, subChatId, projectId: '', userMessage });
    return true;
  } catch (error) {
    log.warn('[bot] work from an app was not started', error);
    giveUpOrWait();
    return false;
  }
}

/** Follows one turn after the other until nothing waits, or what waits has to wait longer. */
async function work(openChat: () => BotChat, isOn: () => boolean): Promise<void> {
  const db = botHost.getDatabase();
  const isOver = (): boolean => {
    const { waiting, now } = readGiven(db);
    return now.length === 0 && (waiting.length === 0 || hasToWait());
  };
  while (!isOver()) {
    // Before the first look too, so that what is given together is done together.
    await sleep(GIVEN_TIMING.lookMs, undefined, { ref: false });
    if (!isOn()) return;
    const home = openChat();
    const isMidWork = await homeHost.isMidWork(home.subChatId);
    if (!isOn()) return;
    if (isMidWork) continue;
    // Read only now: the owner may have stopped it, or written, in the meantime.
    const { now, message } = readGiven(db);
    if (now.length === 0) {
      if (!isOver() && !(await begin(home))) return;
    } else if (hasAnswered(home, message)) changeGiven(db, () => ({ now: [], tries: 0 }));
    else return giveUpOrWait();
  }
}

let atWork: symbol | null = null;

export function stopGiven(): void {
  atWork = null;
}

/** Begins on what the owner gave, unless it is at it already. Called when there is new work, when the bot
 * wakes up, and each minute for what came to nothing. */
export function startGiven(openChat: () => BotChat): void {
  if (atWork) return;
  const run = Symbol('work');
  atWork = run;
  const isOn = (): boolean => atWork === run && !homeHost.isQuitting();
  void work(openChat, isOn)
    .catch((error) => captureContained(error, { surface: 'bot', stage: 'work from an app' }))
    .finally(() => {
      if (atWork === run) atWork = null;
    });
}
