import type {
  SubAgentParentView,
  SubAgentState,
  SubAgentView,
} from '../../../shared/types/sub-agents';
import { isBotHome } from '../bot/home/store';
import { getDatabase } from '../db';
import { getSubAgentByChat, listSubAgentsOfTabs, type SubAgentRow } from '../db/repos/sub-agents';
import { getChatById } from '../db/repos/chats';
import { listPendingPermissionRequests } from '../socket/streaming/pending-permission';

/** Whether a card of it waits for the owner. */
export const isAsking = (row: Pick<SubAgentRow, 'subChatId'>): boolean =>
  listPendingPermissionRequests().some(({ subChatId }) => subChatId === row.subChatId);

/** Its state now: one that works while the owner has yet to allow something needs permission. */
export function stateOf(row: Pick<SubAgentRow, 'state' | 'subChatId'>): SubAgentState {
  if (row.state !== 'working') return row.state;
  return isAsking(row) ? 'needs_permission' : 'working';
}

/** Null when its chat is gone. Provider and model are the chat's own, as the owner can change them. */
export async function viewOf(row: SubAgentRow): Promise<SubAgentView | null> {
  const chat = await getChatById(getDatabase(), row.chatId);
  if (!chat) return null;
  const { id, chatId, subChatId, parentChatId, parentSubChatId } = row;
  return {
    id,
    chatId,
    subChatId,
    parentChatId,
    parentSubChatId,
    agent: chat.provider,
    model: chat.composerModelId,
    title: chat.name ?? '',
    state: stateOf(row),
    problem: row.problem,
    startedAt: row.startedAt,
    endedAt: row.endedAt,
  };
}

/** The sub-agent a chat is; null for any other chat. */
export async function subAgentOfChat(chatId: string): Promise<SubAgentView | null> {
  const row = getSubAgentByChat(getDatabase(), chatId);
  return row ? viewOf(row) : null;
}

/** The sub-agents a tab started, oldest first. */
export async function listSubAgents(parentSubChatId: string): Promise<SubAgentView[]> {
  const rows = listSubAgentsOfTabs(getDatabase(), [parentSubChatId]);
  const views = await Promise.all(rows.map(viewOf));
  return views.flatMap((view) => view ?? []);
}

/** The chat a sub-agent's chat works for; null for any other chat. */
export async function parentOfChat(chatId: string): Promise<SubAgentParentView | null> {
  const db = getDatabase();
  const row = getSubAgentByChat(db, chatId);
  const parent = row && (await getChatById(db, row.parentChatId));
  if (!parent) return null;
  return {
    parentChatId: parent.id,
    parentName: parent.name || 'Untitled chat',
    isBot: isBotHome(db, parent.id),
  };
}
