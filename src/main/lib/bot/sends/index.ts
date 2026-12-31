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
import type { BotJobRow } from '../store';
import { dropOpenSend, openSends, saveOpenSend } from './open';
import { type Sender, sendRule } from './rule';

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
const ASK_IN_JOB =
  'Nothing was sent. The owner sees the exact words before a message goes. Leave the page as it is and call bot_ask with kind question, to ask in a few words if you may send it: Frink adds the words itself. Do not send it another way.';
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

/** One question for each chat: other words take the place of the ones it asked about before. */
function dropUnanswered(subChatId: string): void {
  for (const [other, entry] of asked) {
    if (entry.subChatId !== subChatId || entry.approvedAt) continue;
    entry.close.abort();
    asked.delete(other);
  }
}

function ask(sender: Sender, written: Written, key: string): Asked {
  dropUnanswered(sender.subChatId);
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
  asked.set(key, {
    id: crypto.randomUUID(),
    subChatId: sender.subChatId,
    written,
    answer: Promise.resolve({ said: 'gone' }),
    ...(rule && { approvedAt: Date.now() }),
    isUsed: false,
    isWaking: false,
    close: new AbortController(),
  });
  if (rule) return null;
  const job = botScope(sender.subChatId);
  if (job) job.held = wordsShown(written);
  return ASK_IN_JOB;
}

/** A task goes on. A bare yes is for the words that went with its question. Whatever else it held was
 * not seen, or is to change, and a later yes must not be for that. */
export function answerHeld(
  subChatId: string,
  { ask, reply, preview }: Pick<BotJobRow, 'ask' | 'reply' | 'preview'>,
): void {
  if (ask === 'question' && reply !== null && isOnlyYes(reply)) {
    for (const entry of asked.values()) {
      if (entry.subChatId !== subChatId || wordsShown(entry.written) !== preview) continue;
      entry.approvedAt ??= Date.now();
    }
  }
  dropUnanswered(subChatId);
}

/** Shows the owner what would be sent. Null once they said yes, else what the agent is told. */
export async function askToSend(sender: Sender, written: Written): Promise<string | null> {
  if (sendRule(sender) === 'never') return DRAFT_ONLY;
  const key = keyOf(sender.subChatId, written);
  const known = asked.get(key);
  if (known?.approvedAt) asked.delete(key);
  if (known?.isUsed) return PRESSED;
  if (botScope(sender.subChatId)) return askInJob(sender, written, key);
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
