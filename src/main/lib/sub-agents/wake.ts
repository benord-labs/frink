import { setTimeout as sleep } from 'node:timers/promises';
import log from 'electron-log';
import {
  SUB_AGENT_SOURCE,
  type SubAgentSavedState,
  type SubAgentView,
} from '../../../shared/types/sub-agents';
import { homeTools } from '../bot/home/registry';
import { isBotHome } from '../bot/home/store';
import { getDatabase } from '../db';
import { getChatById } from '../db/repos/chats';
import { getChatAiAccount } from '../db/repos/project-ai-accounts';
import {
  getSubAgent,
  listSubAgentsOfTabs,
  type SubAgentRow,
  updateSubAgent,
} from '../db/repos/sub-agents';
import { transcriptHasMessage } from '../db/repos/sub-chat-messages';
import type { Chat } from '../db/schema';
import { captureContained } from '../sentry';
import type { MessageSendPayload } from '../socket/client';
import { ChatBusyError, DuplicateMessageError } from '../socket/execution/send-admission';
import { SUB_AGENT_TIMING, subAgentHost } from './host';
import { viewOf } from './view';

/** Wakes in a row without a word from the owner: a chat and its sub-agents must not go on for ever. */
const MAX_WAKES = 5;
const MAX_FAILURES = 5;

/** The ends a parent hears of. It is not told of one that was stopped. */
const HOW_IT_WENT: Partial<Record<SubAgentSavedState, string>> = {
  done: 'has finished',
  failed: 'could not finish',
  cut_off: 'was cut off, because Frink closed in the middle of its job',
};

/** Its job is over, and its parent has neither read the answer nor been woken for it. */
export const isUntold = ({ state, toldAt }: SubAgentRow): boolean =>
  toldAt === null && HOW_IT_WENT[state] !== undefined;

/** The chat to wake; null when it was archived, lost its login or was woken often enough. */
async function chatToWake(row: SubAgentRow): Promise<Chat | null> {
  const db = getDatabase();
  const started = listSubAgentsOfTabs(db, [row.parentSubChatId]);
  if (started.reduce((sum, { wakes }) => sum + wakes, 0) >= MAX_WAKES) return null;
  const chat = await getChatById(db, row.parentChatId);
  if (!chat || chat.archivedAt || !(await getChatAiAccount(db, chat))) return null;
  return chat;
}

function wakeMessage(row: SubAgentRow, view: SubAgentView): MessageSendPayload['userMessage'] {
  const { id, chatId, agent, model, title } = view;
  const text = `Your sub-agent ${JSON.stringify(title)} (id ${id}) ${HOW_IT_WENT[row.state]}. Call check_agent with that id to see what came of it. Frink wrote this message, not the owner.`;
  return {
    // One message for each job, however often it is tried.
    id: `sub-agent-${id}-${row.startedAt}`,
    role: 'user',
    parts: [{ type: 'text', text }],
    metadata: {
      source: SUB_AGENT_SOURCE,
      subAgent: { id, chatId, agent, model, title, state: row.state },
    },
  };
}

class AlreadyTold extends Error {}

type Told = 'told' | 'busy' | 'failed';

type News = { row: SubAgentRow; chat: Chat; view: SubAgentView };

/** Sends the message, unless the parent read the answer first. `sent` also when an earlier try saved
 * and started it. */
async function deliver(id: string, payload: MessageSendPayload): Promise<Told | 'sent'> {
  try {
    await subAgentHost.send(payload, async () => {
      const now = getSubAgent(getDatabase(), id);
      if (!now || !isUntold(now)) throw new AlreadyTold();
    });
  } catch (error) {
    if (error instanceof AlreadyTold) return 'told';
    if (error instanceof ChatBusyError) return 'busy';
    if (!(error instanceof DuplicateMessageError)) {
      log.warn('[sub-agents] a chat could not be woken', error);
      return 'failed';
    }
  }
  return 'sent';
}

async function tell({ row, chat, view }: News, isRetry: boolean): Promise<Told> {
  const { parentSubChatId: subChatId } = row;
  const userMessage = wakeMessage(row, view);
  const isSaved = isRetry && transcriptHasMessage(getDatabase(), subChatId, userMessage.id);
  const payload: MessageSendPayload = {
    chatId: chat.id,
    subChatId,
    projectId: chat.projectId ?? '',
    userMessage,
    ...(isSaved && { trigger: 'regenerate-message' }),
  };
  const outcome = await deliver(row.id, payload);
  if (outcome !== 'sent') return outcome;
  const db = getDatabase();
  const now = getSubAgent(db, row.id);
  // The owner may have given it a new job meanwhile, which has yet to be told.
  if (now?.startedAt === row.startedAt) {
    updateSubAgent(db, row.id, { toldAt: subAgentHost.now(), wakes: now.wakes + 1 });
  }
  return 'told';
}

/** After a launch the bot's chat has the bot's instructions and tools only once its apps started. */
const isBotStarting = ({ parentChatId, parentSubChatId }: SubAgentRow): boolean =>
  isBotHome(getDatabase(), parentChatId) && !homeTools(parentSubChatId);

/** What there is to tell, and to which chat; null when there is nothing to tell anymore. */
async function newsOf(id: string): Promise<News | null> {
  const row = getSubAgent(getDatabase(), id);
  if (!row || !isUntold(row)) return null;
  const chat = await chatToWake(row);
  const view = chat && (await viewOf(row));
  return chat && view ? { row, chat, view } : null;
}

/** One look at whether the parent can be told now; null when there is nothing to tell anymore.
 * `isRetry`: an earlier try failed. Its message may be saved, with no turn started for it. */
async function tryToTell(id: string, isRetry: boolean): Promise<Told | null> {
  const news = await newsOf(id);
  if (!news) return null;
  const { row } = news;
  if (isBotStarting(row) || (await subAgentHost.isMidWork(row.parentSubChatId))) return 'busy';
  return tell(news, isRetry);
}

const waking = new Set<string>();

async function wakeWhenIdle(id: string): Promise<void> {
  for (let failures = 0; failures < MAX_FAILURES;) {
    // Before the first look too: a parent that waits in check_agent reads the answer itself.
    await sleep(SUB_AGENT_TIMING.wakeMs, undefined, { ref: false });
    if (subAgentHost.isQuitting()) return;
    const told = await tryToTell(id, failures > 0);
    if (told === null || told === 'told') return;
    if (told === 'failed') failures += 1;
  }
}

/** Tells the parent, with one short message, that a sub-agent's job is over, once the parent is not
 * busy and unless it has read the answer by then. */
export function wakeParent(id: string): void {
  if (waking.has(id)) return;
  waking.add(id);
  void wakeWhenIdle(id)
    .catch((error) => captureContained(error, { surface: 'sub-agents', stage: 'waking a chat' }))
    .finally(() => waking.delete(id));
}
