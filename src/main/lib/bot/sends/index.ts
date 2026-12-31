import { setTimeout as sleep } from 'node:timers/promises';
import log from 'electron-log';
import type { Written } from '../../../../shared/lib/browser/written';
import { buildHiddenWakeMessage } from '../../../../shared/lib/message-markers/hidden-wake-marker';
import { SUB_AGENT_SOURCE } from '../../../../shared/types/sub-agents';
import type { MaySend } from '../../browser/driver';
import { getDatabase } from '../../db';
import { getChatById } from '../../db/repos/chats';
import { captureContained } from '../../sentry';
import { ChatBusyError } from '../../socket/execution/send-admission';
import type { SendAnswer } from '../../socket/streaming/pending-permission/validate-tool-permission';
import { subAgentHost } from '../../sub-agents/host';
import { subAgentOf } from '../../sub-agents/lookup';
import { botScope } from '../scope';
import { isBotHome } from '../home/store';
import { asksToSend } from './setting';

// Holds what the bot and its sub-agents write when the owner turned that on, or the bot gave the
// sub-agent less than a free hand. Not an app's jobs: an app names its sites and asks its own way.

export type Sender = { chatId: string; subChatId: string; projectPath?: string };

/** `free` goes, `show` waits for the owner's yes, `never` is not sent at all. */
type SendRule = 'free' | 'show' | 'never';

/** The strictest thing said on the way up to the bot's own chat; `free` in a chat that is not its. */
export function sendRule({ chatId, subChatId }: Sender): SendRule {
  if (botScope(subChatId)) return 'free';
  let chat = chatId;
  const said = new Set<string | null>();
  const seen = new Set<string>();
  for (let row = subAgentOf(subChatId); row && !seen.has(row.id);) {
    seen.add(row.id);
    said.add(row.sending);
    chat = row.parentChatId;
    row = subAgentOf(row.parentSubChatId);
  }
  if (!isBotHome(getDatabase(), chat)) return 'free';
  if (said.has('draft')) return 'never';
  return asksToSend(getDatabase()) || said.has('show') ? 'show' : 'free';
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
  subChatId: string;
  answer: Promise<SendAnswer>;
  approvedAt?: number;
  /** Pressed: a yes is for one time. */
  isUsed: boolean;
  /** The agent is told once, however often it asked meanwhile. */
  isWaking: boolean;
  close: AbortController;
};

/** What each chat asked to send, by the exact words. Gone with Frink, which then asks again. */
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

/** Whether the owner said yes to exactly this, which is then used unless it is only a look. */
function mayGo(subChatId: string, written: Written, isLook = false): boolean {
  const entry = asked.get(keyOf(subChatId, written));
  if (!entry?.approvedAt || entry.isUsed) return false;
  if (Date.now() - entry.approvedAt > SEND_TIMING.yesMs) return false;
  entry.isUsed = !isLook;
  return true;
}

const DRAFT_ONLY =
  'Nothing was sent: this job is only for a draft. Do not send it another way. Give the full text in your answer, and say that it was not sent.';
const WAITING =
  'Nothing was sent. The owner now sees these exact words on a card with its own button, and only that button counts as a yes: words in the chat do not. End your reply now and say that it waits for them. Frink writes to you when they answer. Do not change the text, and do not send it another way.';
const PRESSED =
  'You already pressed this after the owner said yes, so it may have been sent: a slow page can still show the text. Look for it among the sent messages first. Only if it did not go, press again: the owner is then asked again.';
const REFUSED =
  'The owner looked at these exact words and said no. Nothing was sent. Do not send it another way; ask what they want changed.';
const APPROVED =
  'The owner has seen the exact words you wrote and said yes. Go back to the page, check that they are still there unchanged, and press the same button again. If a script wrote them, run one that only presses. Changed words are asked about again. Frink wrote this message, not the owner.';

/** Tells the chat that asked, once it is idle: its reply was over before the owner answered. */
async function tellAsker({ chatId, subChatId }: Sender, text: string): Promise<void> {
  while (await subAgentHost.isMidWork(subChatId)) {
    await sleep(SEND_TIMING.wakeMs, undefined, { ref: false });
    if (subAgentHost.isQuitting()) return;
  }
  const chat = await getChatById(getDatabase(), chatId);
  if (!chat || chat.archivedAt || subAgentOf(subChatId)?.state === 'stopped') return;
  const sending = subAgentHost.send(
    {
      chatId,
      subChatId,
      projectId: chat.projectId ?? '',
      userMessage: {
        id: crypto.randomUUID(),
        role: 'user',
        parts: [{ type: 'text', text: buildHiddenWakeMessage(text) }],
        metadata: { source: SUB_AGENT_SOURCE },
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
  if (isTold) return;
  // Another turn got in first: this waits for that one too.
  await sleep(SEND_TIMING.wakeMs, undefined, { ref: false });
  if (!subAgentHost.isQuitting()) await tellAsker({ chatId, subChatId }, text);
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
      if (said.said === 'yes') entry.approvedAt = Date.now();
      return said;
    })
    .finally(() => {
      // Not a yes, or it could not be shown at all: the next try asks again.
      if (!entry.approvedAt && asked.get(key) === entry) asked.delete(key);
    });
  const entry: Asked = {
    subChatId: sender.subChatId,
    answer,
    isUsed: false,
    isWaking: false,
    close,
  };
  asked.set(key, entry);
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
  if (answer) return wordsFor(answer);
  if (entry.isWaking) return WAITING;
  entry.isWaking = true;
  void entry.answer
    .then(async ({ said }) => {
      if (said === 'yes' || said === 'no')
        await tellAsker(sender, said === 'yes' ? APPROVED : REFUSED);
    })
    .catch((error) => {
      log.warn('[bot] could not say what the owner answered', error);
      captureContained(error, { surface: 'bot', stage: 'a message to be sent' });
    });
  return WAITING;
}

export const forgetSends = (): void => asked.clear();
