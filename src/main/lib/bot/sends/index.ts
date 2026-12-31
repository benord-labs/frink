import { setTimeout as sleep } from 'node:timers/promises';
import log from 'electron-log';
import type { Written } from '../../../../shared/lib/browser/written';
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
import { dropOpenSend, openSends, saveOpenSend, type Sender } from './open';
import { type Tab, toldByBot } from './origin';
import { asksToSend } from './setting';

// Holds what the bot, its sub-agents and the Flows they start write when the owner turned that on, or the
// bot gave the sub-agent less than a free hand. Not an app's jobs: an app names its sites and asks its own way.

export type { Sender };

/** `free` goes, `show` waits for the owner's yes, `never` is not sent at all. */
type SendRule = 'free' | 'show' | 'never';

/** The strictest thing said on the way up to the bot's own chat; `free` in a chat that is not its. */
export function sendRule(sender: Tab): SendRule {
  if (botScope(sender.subChatId)) return 'free';
  const told = toldByBot(sender);
  if (!told) return 'free';
  if (told.has('draft')) return 'never';
  return asksToSend(getDatabase()) || told.has('show') ? 'show' : 'free';
}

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

type Asked = {
  id: string;
  subChatId: string;
  written: Written;
  answer: Promise<SendAnswer>;
  approvedAt?: number;
  /** Pressed: a yes is for one time. */
  isUsed: boolean;
  /** The agent is told once, however often it asked meanwhile. */
  isWaking: boolean;
  close: AbortController;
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

/** Whether the owner said yes to exactly this, which is then used unless it is only a look. */
function mayGo(subChatId: string, written: Written, isLook = false): boolean {
  const entry = asked.get(keyOf(subChatId, written));
  if (!entry || !isApproved(entry) || entry.isUsed) return false;
  entry.isUsed = !isLook;
  return true;
}

const DRAFT_ONLY =
  'Nothing was sent: this job is only for a draft. Do not send it another way. Give the full text in your answer, and say that it was not sent.';
const WAITING =
  'Nothing was sent. The owner now sees these exact words on a card with its own button, and only that button counts as a yes: words in the chat do not. End your reply now and say that it waits for them. Frink writes to you when they answer. Do not change the text, and do not send it another way.';
const WAITING_IN_FLOW =
  'Nothing was sent. The owner now sees these exact words on a card with its own button, and only that button counts as a yes. Press the same button again to go on waiting for it, up to five times. If they still have not answered, signal awaiting_input and say that a message waits for their yes on its card. Do not say the step is done, do not change the text, and do not send it another way.';
const UNANSWERED =
  'The owner did not answer the card with your message for a day, so it is closed. Nothing was sent. Do not ask again by yourself: say in one short message what was not sent, and that you can ask again if they still want it. Frink wrote this message, not the owner.';
const PRESSED =
  'You already pressed this after the owner said yes, so it may have been sent: a slow page can still show the text. Look for it among the sent messages first. Only if it did not go, press again: the owner is then asked again.';
const REFUSED =
  'The owner looked at these exact words and said no. Nothing was sent. Do not send it another way; ask what they want changed.';
const APPROVED =
  'The owner has seen the exact words you wrote and said yes. Go back to the page, check that they are still there unchanged, and press the same button again. If a script wrote them, run one that only presses. Changed words are asked about again. Frink wrote this message, not the owner.';

/** A yes of the owner: what it was for, and whether that was pressed. */
export type YesTo = Pick<Asked, 'written' | 'isUsed'>;

/** Every yes until its time is over, also a used one: the bot may still look what came of it. */
const yeses = new Map<string, Asked>();

/** The yes that a wake was about; null once its time is over, or after a restart. */
export function yesTo(id: string): YesTo | null {
  const entry = yeses.get(id);
  return entry && isApproved(entry) ? entry : null;
}

/** Tells the chat that asked, once it is idle: its reply was over before the owner answered. False when
 * Frink ended first. */
async function tellAsker(sender: Sender, entry: Asked, text: string): Promise<boolean> {
  const { chatId, subChatId } = sender;
  while (await subAgentHost.isMidWork(subChatId)) {
    await sleep(SEND_TIMING.wakeMs, undefined, { ref: false });
    if (subAgentHost.isQuitting()) return false;
  }
  // It asked again in the turn that was running, and pressed.
  if (entry.isUsed) return true;
  const chat = await getChatById(getDatabase(), chatId);
  if (!chat || chat.archivedAt || subAgentOf(subChatId)?.state === 'stopped') return true;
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
        parts: [{ type: 'text', text: buildHiddenWakeMessage(text) }],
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
  if (isTold) return true;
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

function ask(sender: Sender, written: Written, key: string): Asked {
  // One card for each chat: other words take the place of the ones it asked about before.
  for (const [other, entry] of asked) {
    if (entry.subChatId !== sender.subChatId || entry.approvedAt) continue;
    entry.close.abort();
    asked.delete(other);
  }
  const close = new AbortController();
  const answer = import('../../socket/streaming/pending-permission/validate-tool-permission')
    .then(({ requestSend }) => requestSend(sender, written, close.signal, SEND_TIMING.cardMs))
    .then((said) => {
      // An answer is their word as much as a message: without this, five leave the bot unwoken.
      const helper =
        said.said === 'yes' || said.said === 'no' ? subAgentOf(sender.subChatId) : null;
      if (helper) forgetWakes(getDatabase(), helper.parentSubChatId);
      if (said.said !== 'yes') return said;
      entry.approvedAt = Date.now();
      yeses.set(entry.id, entry);
      return said;
    })
    .finally(() => {
      // Not a yes, or it could not be shown at all: the next try asks again.
      if (!entry.approvedAt && asked.get(key) === entry) asked.delete(key);
    });
  const entry: Asked = {
    id: crypto.randomUUID(),
    subChatId: sender.subChatId,
    written,
    answer,
    isUsed: false,
    isWaking: false,
    close,
  };
  asked.set(key, entry);
  saveOpenSend(getDatabase(), { sender, written });
  return entry;
}

const wordsFor = (answer: SendAnswer): string | null => {
  if (answer.said === 'yes') return null;
  if (answer.said === 'refused') return answer.why;
  return answer.said === 'no' ? REFUSED : WAITING;
};

/** Shows the owner what would be sent. Null once they said yes, else what the agent is told. */
export async function askToSend(sender: Sender, written: Written): Promise<string | null> {
  if (sendRule(sender) === 'never') return DRAFT_ONLY;
  const key = keyOf(sender.subChatId, written);
  const known = asked.get(key);
  if (known?.approvedAt) asked.delete(key);
  if (known?.isUsed) return PRESSED;
  const entry = known && !known.approvedAt ? known : ask(sender, written, key);
  const stopWaiting = new AbortController();
  const late = sleep(SEND_TIMING.waitMs, null, { signal: stopWaiting.signal }).catch(() => null);
  const answer = await Promise.race([entry.answer, late]);
  stopWaiting.abort();
  if (answer) {
    if (answer.said !== 'gone') dropOpenSend(getDatabase(), { sender, written });
    return wordsFor(answer);
  }
  tellLater(sender, entry);
  const flow = await getActiveFlowRunForSubChat(getDatabase(), sender.subChatId);
  return flow ? WAITING_IN_FLOW : WAITING;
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
}
