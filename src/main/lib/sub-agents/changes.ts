import { SUB_AGENTS_CHANGED, type SubAgentsChangedPayload } from '../../../shared/types/sub-agents';
import { getDatabase } from '../db';
import { stopSubAgentsOfChats } from '../db/repos/sub-agents';
import { broadcastToRenderer } from '../socket/client';
import { onLiveChatEvent } from '../socket/streaming/live-stream/events';
import { subAgentOf } from './lookup';

const ASK_CHANNELS: ReadonlySet<string> = new Set([
  'socket:permission-request',
  'socket:permission-response',
  'socket:permission-dismiss',
]);

/** Tells every window to read this sub-agent again. */
export function subAgentChanged({ chatId, parentChatId }: SubAgentsChangedPayload): void {
  const payload: SubAgentsChangedPayload = { chatId, parentChatId };
  broadcastToRenderer(SUB_AGENTS_CHANGED, payload);
}

/** Waiting for the owner's yes is not saved, so its start and end are told from the requests. */
export function watchSubAgentAsks(): () => void {
  return onLiveChatEvent(({ channel, subChatId }) => {
    if (!subChatId || !ASK_CHANNELS.has(channel)) return;
    const row = subAgentOf(subChatId);
    if (row) subAgentChanged(row);
  });
}

/** The owner is archiving or deleting these chats. Goes before their turns are stopped, so that no
 * end of a sub-agent wakes one of them meanwhile. */
export function endSubAgentsOf(parentChatIds: string[]): void {
  stopSubAgentsOfChats(getDatabase(), parentChatIds, Date.now()).forEach(subAgentChanged);
}
