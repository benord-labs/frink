import { setTimeout as sleep } from 'node:timers/promises';
import log from 'electron-log';
import { type Written, writtenText } from '../../../../shared/lib/browser/written';
import { buildHiddenWakeMessage } from '../../../../shared/lib/message-markers/hidden-wake-marker';
import { SUB_AGENT_SOURCE } from '../../../../shared/types/sub-agents';
import type { MaySend } from '../../browser/driver';
import { getDatabase } from '../../db';
import { getChatById } from '../../db/repos/chats';
import { getActiveFlowRunForSubChat } from '../../db/repos/flow-runs';
import { forgetWakes } from '../../db/repos/sub-agents';
import { captureContained } from '../../sentry';
import { ChatBusyError } from '../../socket/execution/send-admission';
import type { SendAnswer } from '../../socket/streaming/pending-permission/validate-tool-permission';
import { subAgentHost } from '../../sub-agents/host';
import { subAgentOf } from '../../sub-agents/lookup';
import { botScope } from '../scope';
import { isOnlyYes } from '../home/consent';
import { readHome } from '../home/store';
import type { BotJobRow } from '../store';
import { type Asked, justAsked } from './asked';
import { forgetTyped, moment } from './moments';
import { dropOpenSend, openSends, saveOpenSend } from './open';
import { type Tab, toldByBot } from './origin';
import { type Sender, sendRule } from './rule';
import { denyService, serviceCards } from './service-cards';

// Holds what the bot, its sub-agents and the Flows they start write when the owner turned that on, or the
// bot gave the sub-agent less than a free hand. Not an app's jobs: an app names its sites and asks its own way.

/** Injection seam for tests; production keeps the defaults. */
export const SEND_TIMING = {
  /** Agents give up on a tool call after about a minute. */
  waitMs: 45_000,
  /** The owner may be out for the day. */
  cardMs: 24 * 60 * 60_000,
  wakeMs: 1_500,
  /** Time to finish the reply that is running and to open the page again, not to send it next week. */
  yesMs: 60 * 60_000,
};

/** What each chat asked to send, by the exact words. Gone with Frink, which then shows the open ones
 * again: see open.ts. */
const asked = new Map<string, Asked>();

/** The button too: a yes to attaching a file beside these words is not one to sending them. */
const keyOf = (subChatId: string, { url, thread, button, fields, messages }: Written): string =>
  JSON.stringify([subChatId, url, thread, button, fields, messages]);

/** What holds a message in this chat; undefined where none is held. */
export function gateFor(sender: Sender): MaySend | undefined {
  const rule = sendRule(sender);
  if (rule === 'free') return undefined;
  return (written, isLook) => rule === 'show' && mayGo(sender.subChatId, written, isLook);
}

const isApproved = ({ approvedAt }: Asked): boolean =>
  approvedAt !== undefined && Date.now() - approvedAt <= SEND_TIMING.yesMs;

/** The owner's yes to this. In the same conversation it takes the place of one to other words: they get
 * one of the two sent, not both. */
function approve(entry: Asked): void {
  entry.approvedAt = Date.now();
  entry.yesAt ??= moment();
  const { url, thread } = entry.written;
  for (const other of asked.values()) {
    const { written } = other;
    const isSamePlace = written.url === url && written.thread === thread;
    if (other === entry || other.subChatId !== entry.subChatId || !isSamePlace) continue;
    if (!other.approvedAt || other.isUsed) continue;
    Object.assign(other, { approvedAt: undefined, isTold: true });
    asked.delete(other.key);
  }
}

/** Whether the owner said yes to exactly this, which is then used unless it is only a look. */
function mayGo(subChatId: string, written: Written, isLook = false): boolean {
  const entry = asked.get(keyOf(subChatId, written));
  if (!entry || !isApproved(entry) || entry.isUsed) return false;
  entry.isUsed = !isLook;
  return true;
}

const DRAFT_ONLY =
  'Nothing was sent: this job is only for a draft. Do not send it another way. Give the full text in your answer, and say that it was not sent.';
const ASK_IN_JOB =
  'Nothing was sent. The owner sees the exact words before a message goes. Leave the page as it is and call bot_ask with kind question, to ask in a few words if you may send it: Frink adds the words itself. Do not send it another way.';
const WAITING =
  'Nothing was sent. The owner now sees these exact words on a card with its own button, and only that button counts as a yes: words in the chat do not. End your reply now and say that it waits for them. Frink writes to you when they answer. Do not change the text, and do not send it another way.';
const WAITING_IN_FLOW =
  'Nothing was sent. The owner now sees these exact words on a card with its own button, and only that button counts as a yes. Press the same button again to go on waiting for it, up to five times. If they still have not answered, signal awaiting_input and ask them to answer here with any words once they are ready: the message then comes on a new card, and they press yes on that one. Once they answered, press the same button again. Do not say the step is done, do not change the text, and do not send it another way.';
const UNANSWERED =
  'The owner did not answer the card with your message for a day, so it is closed. Nothing was sent. Do not ask again by yourself: say in one short message what was not sent, and that you can ask again if they still want it. Frink wrote this message, not the owner.';
const PRESSED =
  'You already pressed this after the owner said yes, so it may have been sent: a slow page can still show the text. Look for it among the sent messages first. Only if it did not go, press again: the owner is then asked again.';
const REFUSED =
  'The owner looked at these exact words and said no. Nothing was sent. Do not send it another way; ask what they want changed.';
const APPROVED =
  'The owner has seen the exact words you wrote and said yes. Go back to the page, check that they are still there unchanged, and press the same button again. If a script wrote them, run one that only presses. Changed words are asked about again. Frink wrote this message, not the owner.';

const CLOSED_BY_WORDS =
  'The owner wrote in this chat instead of pressing a button, so the card is closed and nothing was sent. Read what they write before you do anything else. Only if they still want exactly this sent, press the same button again: they then get a new card.';
const CLOSES_BY_WORDS =
  ' If they write in this chat instead, the card closes and nothing is sent. Read what they write then, and only if they still want exactly this sent, press the same button again for a new card.';

const TAKEN_BACK_HERE =
  'The owner said yes to your message, but wrote something in this chat before it went, so that yes does not count anymore and nothing was sent. If you have not read what they wrote, end your reply now: it comes to you next. If you have, and they still want exactly this sent, press the same button again: they then get a new card.';
const FROM_FRINK = ' Frink wrote this message, not the owner.';
const TAKEN_BACK =
  'The owner said yes to your message, but wrote something else before it went, so that yes does not count anymore and nothing was sent. Do not press the button again by yourself. End your reply and say that it was not sent.';

/** Whether the yes to this came from a card, so the agent does not say that there was none. */
export const isSeen = ({ subChatId }: Sender, written: Written): boolean =>
  asked.get(keyOf(subChatId, written))?.isSeen === true;

/** A yes of the owner: what it was for, and whether that was pressed. */
export type YesTo = Pick<Asked, 'written' | 'isUsed'>;

/** Every yes until its time is over, also a used one: the bot may still look what came of it. */
const yeses = new Map<string, Asked>();

/** The yes that a wake was about; null once its time is over, or after a restart. */
export function yesTo(id: string): YesTo | null {
  const entry = yeses.get(id);
  return entry && isApproved(entry) ? entry : null;
}

/** Nothing is left to tell: it pressed, it was told already, the words are in its own chat for it to
 * read, or it asked the owner again meanwhile. */
const isToldAll = (entry: Asked): boolean =>
  entry.isUsed ||
  entry.isTold === true ||
  entry.isClosedHere === true ||
  (entry.takenBack !== undefined && (asked.get(entry.key) ?? entry) !== entry);

const takenBackText = ({ takenBack, subChatId }: Asked): string | null => {
  if (!takenBack) return null;
  return takenBack.in === subChatId ? TAKEN_BACK_HERE : TAKEN_BACK;
};

/** Tells the chat that asked, once it is idle: its reply was over before the owner answered. False when
 * Frink ended first. */
async function tellAsker(sender: Sender, entry: Asked, text: string): Promise<boolean> {
  const { chatId, subChatId } = sender;
  while (await subAgentHost.isMidWork(subChatId)) {
    await sleep(SEND_TIMING.wakeMs, undefined, { ref: false });
    if (subAgentHost.isQuitting()) return false;
  }
  if (isToldAll(entry)) return true;
  const chat = await getChatById(getDatabase(), chatId);
  if (!chat || chat.archivedAt || subAgentOf(subChatId)?.state === 'stopped') return true;
  const over = takenBackText(entry);
  const metadata = entry.approvedAt
    ? { source: SUB_AGENT_SOURCE, yesTo: entry.id }
    : { source: SUB_AGENT_SOURCE };
  const sending = subAgentHost.send(
    {
      chatId,
      subChatId,
      projectId: chat.projectId ?? '',
      userMessage: {
        id: crypto.randomUUID(),
        role: 'user',
        parts: [
          {
            type: 'text',
            text: buildHiddenWakeMessage(over ? over + FROM_FRINK : text),
          },
        ],
        metadata,
      },
    },
    async () => undefined,
  );
  const isTold = await sending.then(
    () => true,
    (error) => {
      if (error instanceof ChatBusyError) return false;
      throw error;
    },
  );
  if (isTold) {
    // Told, so its next press is a new question.
    if (over && !entry.takenBack?.unread.size) asked.delete(entry.key);
    return true;
  }
  // Another turn got in first: this waits for that one too.
  await sleep(SEND_TIMING.wakeMs, undefined, { ref: false });
  return !subAgentHost.isQuitting() && tellAsker(sender, entry, text);
}

const TOLD = { yes: APPROVED, no: REFUSED, gone: UNANSWERED };

/** Its reply will be over before the owner answers, so the answer goes to its chat. */
function tellLater(sender: Sender, entry: Asked): void {
  if (entry.isWaking) return;
  entry.isWaking = true;
  void entry.answer
    .then(async ({ said }) => {
      // Frink closed the card itself: to quit, or for other words.
      if (said === 'gone' && (subAgentHost.isQuitting() || entry.close.signal.aborted)) return;
      const isDone = said === 'refused' || (await tellAsker(sender, entry, TOLD[said]));
      if (isDone) dropOpenSend(getDatabase(), { sender, written: entry.written });
    })
    .catch((error) => {
      log.warn('[bot] could not say what the owner answered', error);
      captureContained(error, { surface: 'bot', stage: 'a message to be sent' });
    });
}

/** One question for each chat: other words take the place of the ones it asked about before. */
function dropUnanswered(subChatId: string): void {
  for (const entry of asked.values()) {
    if (entry.subChatId !== subChatId || entry.approvedAt) continue;
    entry.close.abort();
    asked.delete(entry.key);
  }
}

function ask(sender: Sender, written: Written, key: string): Asked {
  dropUnanswered(sender.subChatId);
  const close = new AbortController();
  const answer = import('../../socket/streaming/pending-permission/validate-tool-permission')
    .then(({ requestSend }) => requestSend(sender, written, close.signal, SEND_TIMING.cardMs))
    .then((pressed): SendAnswer => {
      const said: SendAnswer = entry.closedFor ? { said: 'no' } : pressed;
      // An answer is their word as much as a message: without this, five leave the bot unwoken.
      const helper =
        said.said === 'yes' || said.said === 'no' ? subAgentOf(sender.subChatId) : null;
      if (helper) forgetWakes(getDatabase(), helper.parentSubChatId);
      if (said.said !== 'yes') return said;
      entry.isSeen = !said.isByRule;
      approve(entry);
      yeses.set(entry.id, entry);
      return said;
    })
    .finally(() => {
      // Not a yes, or it could not be shown at all: the next try asks again.
      if (!entry.yesAt && asked.get(key) === entry) asked.delete(key);
    });
  const entry = justAsked(sender, { key, written, answer, close, isCard: true });
  asked.set(key, entry);
  saveOpenSend(getDatabase(), { sender, written });
  return entry;
}

const wordsFor = (answer: SendAnswer): string | null => {
  if (answer.said === 'yes') return null;
  if (answer.said === 'refused') return answer.why;
  return answer.said === 'no' ? REFUSED : WAITING;
};

/** What the owner sees with a task's question. Unlike a card, a question doesn't name the site. */
const wordsShown = (written: Written): string => {
  const site = { name: 'Site', value: new URL(written.url).host };
  return writtenText({ ...written, fields: [site, ...written.fields] });
};

/** A task has no chat the owner looks at, so it stops with a question, which has the words. */
async function askInJob(sender: Sender, written: Written, key: string): Promise<string | null> {
  const { ruleForSend } =
    await import('../../socket/streaming/pending-permission/validate-tool-permission');
  const rule = await ruleForSend(sender, written);
  if (rule?.said === 'refused') return rule.why;
  dropUnanswered(sender.subChatId);
  const answer = Promise.resolve<SendAnswer>({ said: 'gone' });
  const close = new AbortController();
  const entry = justAsked(sender, { key, written, answer, close, isCard: false });
  asked.set(key, entry);
  if (rule) {
    approve(entry);
    return null;
  }
  const job = botScope(sender.subChatId);
  if (job) job.held = wordsShown(written);
  return ASK_IN_JOB;
}

/** The site of the message a task's question is about; null for words that no page waits to send. */
export function siteOfHeld(subChatId: string | null, preview: string): string | null {
  const held = [...asked.values()].findLast(
    (entry) => entry.subChatId === subChatId && wordsShown(entry.written) === preview,
  );
  return held ? new URL(held.written.url).origin : null;
}

/** The owner answered a task's question. It can be a while until the task goes on, and only what they
 * type from now on can take that answer back. */
export function markAnswered(subChatId: string): void {
  for (const entry of asked.values()) {
    if (entry.subChatId === subChatId && !entry.approvedAt) entry.yesAt = moment();
  }
}

/** A task goes on. A bare yes is for the words that went with its question, and leaves a yes to another
 * message as it was. Any other answer, or a yes to something else, ends every yes not used yet. */
export function answerHeld(
  subChatId: string,
  { ask, reply, preview }: Pick<BotJobRow, 'ask' | 'reply' | 'preview'>,
): void {
  const held = [...asked.values()].filter(
    (entry) => entry.subChatId === subChatId && !entry.isUsed,
  );
  const isYes = ask === 'question' && reply !== null && isOnlyYes(reply);
  // The newest: the same words can have been stopped in another conversation before. Stopped after the
  // answer, they wait for another: a task that a usage limit cut off starts on the same answer again.
  const isMeant = ({ yesAt, written }: Asked) =>
    yesAt !== undefined && wordsShown(written) === preview;
  const meant = isYes ? held.findLast(isMeant) : undefined;
  if (meant) approve(meant);
  else for (const entry of held) Object.assign(entry, { approvedAt: undefined, yesAt: undefined });
  dropUnanswered(subChatId);
}

const isOpenCard = ({ isCard, yesAt, close }: Asked): boolean =>
  isCard && yesAt === undefined && !close.signal.aborted;

const homeId = (): string | undefined => readHome(getDatabase())?.subChatId;

const isOpenOfBot = (entry: Asked): boolean => isOpenCard(entry) && toldByBot(entry) !== null;

/** The owner answered a card in words, which are never a yes: no button stays that would send it. */
function closeCard(entry: Asked, writtenIn: string, tell: string): void {
  entry.closedFor = tell;
  entry.isClosedHere = writtenIn === entry.subChatId;
  entry.close.abort();
}

const whoAsks = ({ subChatId }: Tab): string => {
  if (subChatId === homeId()) return 'you';
  return subAgentOf(subChatId) ? 'a sub-agent of yours' : 'a Flow you started';
};

/** Every card that waits for the owner in a chat that works for the bot, through however many others. */
export function openCards(): { id: string; from: string; message: string }[] {
  const messages = [...asked.values()].filter(isOpenOfBot).map((entry) => ({
    id: entry.id,
    from: whoAsks(entry),
    message: wordsShown(entry.written),
  }));
  const services = serviceCards().map((card) => ({
    id: card.requestId,
    from: whoAsks(card),
    message: `${card.toolName}: ${JSON.stringify(card.prompt?.input)}`,
  }));
  return [...messages, ...services];
}

/** The owner told the bot that this message should not go. False when no such card waits. */
export function turnDown(id: string): boolean {
  const entry = [...asked.values()].find((each) => each.id === id);
  const home = homeId();
  if (!entry) return denyService(id);
  if (!home || !isOpenOfBot(entry)) return false;
  closeCard(entry, home, REFUSED);
  return true;
}

/** The owner wrote in a chat while a card waits there. The bot reads their words and closes its own, as
 * they may be about something else. Other agents have no tool for that, so there any words do. */
function wordsAtCard(entry: Asked, writtenIn: string, isHome: boolean): void {
  if (entry.subChatId !== writtenIn) return;
  if (isHome) entry.stopWaiting?.();
  else closeCard(entry, writtenIn, CLOSED_BY_WORDS);
}

/** What the owner typed at this moment began a turn in this chat, so its agent reads it now. A yes that
 * other words took back stays known while those still wait. */
export function wordsRead(subChatId: string, at: number): void {
  for (const { key, subChatId: asker, takenBack } of asked.values()) {
    if (asker !== subChatId || !takenBack) continue;
    const isRead = takenBack.unread.delete(at) || takenBack.at <= at;
    if (isRead && !takenBack.unread.size) asked.delete(key);
  }
}

/** What the owner typed at this moment waits no longer: steered, refused, or taken out of the queue. */
export function stopWaitingFor(subChatId: string, at: number): void {
  for (const entry of asked.values())
    if (entry.subChatId === subChatId) entry.takenBack?.unread.delete(at);
}

/** What the owner typed in a chat. `isUnread` when it waits there to start a turn later. */
type Typed = { wrote: string; at: number; isUnread: boolean };

/** A yes that was not used is over once the owner writes anything else: "no, wait" comes in any words.
 * What they typed before the yes, or before the card was there, is not about it. */
export function takeBackYeses(subChatId: string, typed: Typed): void {
  if (asked.size === 0 || isOnlyYes(typed.wrote)) return;
  const isHome = homeId() === subChatId;
  for (const entry of asked.values()) {
    if (entry.isUsed || typed.at < (entry.yesAt ?? entry.askedAt)) continue;
    if (isOpenCard(entry)) wordsAtCard(entry, subChatId, isHome);
    else if (isYesWithin(entry, subChatId, isHome)) takeBack(entry, subChatId, typed);
  }
}

/** Whether the owner said yes to this, and words in that chat may be about it: in the bot's own chat
 * about any of them, elsewhere about its own or those of its sub-agents. */
const isYesWithin = ({ yesAt, subChatId }: Asked, writtenIn: string, isHome: boolean): boolean =>
  yesAt !== undefined &&
  (isHome || subChatId === writtenIn || subAgentOf(subChatId)?.parentSubChatId === writtenIn);

function takeBack(entry: Asked, writtenIn: string, { at, isUnread }: Typed): void {
  const { takenBack } = entry;
  const isHere = entry.subChatId === writtenIn;
  entry.approvedAt = undefined;
  const unread = takenBack?.unread ?? new Set();
  if (isHere && isUnread) unread.add(at);
  if (isHere || !takenBack) entry.takenBack = { in: writtenIn, at, unread };
  // A card's stays until its agent knows: pressing again would show a new card right after a no.
  if (!entry.isCard) asked.delete(entry.key);
}

/** A yes the owner took back in this chat, in words its agent has not read: no new card comes before. */
const hasUnread = (subChatId: string): boolean =>
  [...asked.values()].some(
    (entry) => entry.subChatId === subChatId && entry.takenBack?.unread.size,
  );

/** What the agent is told of an earlier yes before the owner is asked again. That yes is then gone;
 * what is still there waits for its answer. */
function tellOfYes(subChatId: string, known: Asked | undefined): string | null {
  if (!known) return hasUnread(subChatId) ? TAKEN_BACK_HERE : null;
  const over = takenBackText(known);
  if (over) known.isTold = true;
  if (!known.isUsed && hasUnread(subChatId)) return TAKEN_BACK_HERE;
  if (known.approvedAt || over) asked.delete(known.key);
  return known.isUsed ? PRESSED : over;
}

/** The owner's answer, if it comes while the agent still waits for this call. */
async function answerInTime(entry: Asked): Promise<SendAnswer | null> {
  const stopWaiting = new AbortController();
  const late = sleep(SEND_TIMING.waitMs, null, { signal: stopWaiting.signal }).catch(() => null);
  entry.stopWaiting = () => stopWaiting.abort();
  const answer = await Promise.race([entry.answer, late]);
  stopWaiting.abort();
  return answer;
}

async function waitingText(subChatId: string): Promise<string> {
  if (await getActiveFlowRunForSubChat(getDatabase(), subChatId)) return WAITING_IN_FLOW;
  return subChatId === homeId() ? WAITING : WAITING + CLOSES_BY_WORDS;
}

/** Shows the owner what would be sent. Null once they said yes, else what the agent is told. */
export async function askToSend(sender: Sender, written: Written): Promise<string | null> {
  if (sendRule(sender) === 'never') return DRAFT_ONLY;
  const key = keyOf(sender.subChatId, written);
  const told = tellOfYes(sender.subChatId, asked.get(key));
  if (told) return told;
  if (botScope(sender.subChatId)) return askInJob(sender, written, key);
  const entry = asked.get(key) ?? ask(sender, written, key);
  const answer = await answerInTime(entry);
  if (answer) {
    if (answer.said !== 'gone') dropOpenSend(getDatabase(), { sender, written });
    return entry.closedFor ?? wordsFor(answer);
  }
  tellLater(sender, entry);
  return waitingText(sender.subChatId);
}

/** With Frink: the cards nobody answered before it ended are there again. */
export function reopenSends(db: ReturnType<typeof getDatabase>): void {
  for (const { sender, written } of openSends(db)) void reopen(sender, written);
}

async function reopen(sender: Sender, written: Written): Promise<void> {
  const db = getDatabase();
  const chat = await getChatById(db, sender.chatId);
  const key = keyOf(sender.subChatId, written);
  // The agent was faster: carried on after the restart, it asked for itself.
  if (openSends(db).every((open) => keyOf(open.sender.subChatId, open.written) !== key)) return;
  if (asked.has(key)) return;
  const isStopped = subAgentOf(sender.subChatId)?.state === 'stopped';
  if (chat && !chat.archivedAt && !isStopped) tellLater(sender, ask(sender, written, key));
  else dropOpenSend(db, { sender, written });
}

export function forgetSends(): void {
  for (const kept of [asked, yeses]) kept.clear();
  forgetTyped();
}
