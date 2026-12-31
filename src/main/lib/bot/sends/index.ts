import { setTimeout as sleep } from 'node:timers/promises';
import log from 'electron-log';
import { type Written, writtenText } from '../../../../shared/lib/browser/written';
import { buildHiddenWakeMessage } from '../../../../shared/lib/message-markers/hidden-wake-marker';
import { SUB_AGENT_SOURCE } from '../../../../shared/types/sub-agents';
import { getDatabase } from '../../db';
import { getChatById } from '../../db/repos/chats';
import { forgetWakes } from '../../db/repos/sub-agents';
import { captureContained } from '../../sentry';
import type { SendAnswer } from '../../socket/streaming/pending-permission/validate-tool-permission';
import { subAgentHost } from '../../sub-agents/host';
import { subAgentOf } from '../../sub-agents/lookup';
import { botScope } from '../scope';
import { sayOf } from '../home/consent';
import { type Sender, sendRule } from './rule';

// Holds what the bot and its sub-agents write when the owner turned that on, or the bot gave the
// sub-agent less than a free hand. Not an app's jobs: an app names its sites and asks its own way.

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
const keyOf = (subChatId: string, { url, button, fields, messages }: Written): string =>
  JSON.stringify([subChatId, url, button, fields, messages]);

/** What holds a message in this chat; undefined where none is held. */
export function gateFor(sender: Sender): ((written: Written) => boolean) | undefined {
  const rule = sendRule(sender);
  if (rule === 'free') return undefined;
  return (written) => rule === 'show' && mayGo(sender.subChatId, written);
}

/** Whether the owner said yes to exactly this. */
function mayGo(subChatId: string, written: Written): boolean {
  const entry = asked.get(keyOf(subChatId, written));
  if (!entry?.approvedAt || entry.isUsed) return false;
  if (Date.now() - entry.approvedAt > SEND_TIMING.yesMs) return false;
  entry.isUsed = true;
  return true;
}

const DRAFT_ONLY =
  'Nothing was sent: this job is only for a draft. Do not send it another way. Give the full text in your answer, and say that it was not sent.';
const ASK_IN_JOB =
  'Nothing was sent. The owner sees the exact words before a message goes. Leave the page as it is and call bot_ask with kind question, to ask in a few words if you may send it: Frink adds the words itself. Do not send it another way.';
const WAITING =
  'Nothing was sent. The owner now sees these exact words on a card with its own button, and only that button counts as a yes: words in the chat do not. End your reply now and say that it waits for them. Frink writes to you when they answer. Do not change the text, and do not send it another way.';
const PRESSED =
  'You already pressed this after the owner said yes, so it may have been sent: a slow page can still show the text. Look for it among the sent messages first. Only if it did not go, press again: the owner is then asked again.';
const REFUSED =
  'The owner looked at these exact words and said no. Nothing was sent. Do not send it another way; ask what they want changed.';
const APPROVED =
  'The owner has seen the exact words you wrote and said yes. Go back to the page, check that they are still there unchanged, and press the same button again. Changed words are asked about again. Frink wrote this message, not the owner.';

/** Tells the chat that asked, once it is idle: its reply was over before the owner answered. */
async function tellAsker({ chatId, subChatId }: Sender, text: string): Promise<void> {
  const chat = await getChatById(getDatabase(), chatId);
  while (await subAgentHost.isMidWork(subChatId)) {
    await sleep(SEND_TIMING.wakeMs, undefined, { ref: false });
    if (subAgentHost.isQuitting()) return;
  }
  const helper = subAgentOf(subChatId);
  if (!chat || chat.archivedAt || helper?.state === 'stopped') return;
  // A press is their word as much as a message: without this, five late ones leave the bot unwoken.
  if (helper) forgetWakes(getDatabase(), helper.parentSubChatId);
  await subAgentHost.send(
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
      if (said.said === 'yes') entry.approvedAt = Date.now();
      else if (asked.get(key) === entry) asked.delete(key);
      return said;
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

/** A task has no chat the owner looks at, so it stops with a question, which has the words. */
async function askInJob(sender: Sender, written: Written, key: string): Promise<string | null> {
  const { ruleForSend } =
    await import('../../socket/streaming/pending-permission/validate-tool-permission');
  const rule = await ruleForSend(sender, written);
  if (rule?.said === 'refused') return rule.why;
  dropUnanswered(sender.subChatId);
  asked.set(key, {
    subChatId: sender.subChatId,
    answer: Promise.resolve({ said: 'gone' }),
    ...(rule && { approvedAt: Date.now() }),
    isUsed: false,
    isWaking: false,
    close: new AbortController(),
  });
  if (rule) return null;
  const job = botScope(sender.subChatId);
  if (job) job.held = writtenText(written);
  return ASK_IN_JOB;
}

/** A task goes on. A yes is for the words that went with its question; without an answer to one, the
 * words it held were not seen, and a later yes must not be for them. */
export function answerHeld(subChatId: string, reply: string | null): void {
  const say = reply === null ? null : sayOf(reply);
  if (say !== 'yes' && say !== 'always') return dropUnanswered(subChatId);
  for (const entry of asked.values()) {
    if (entry.subChatId === subChatId) entry.approvedAt ??= Date.now();
  }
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
