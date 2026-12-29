import { getDatabase } from '../db';
import { getSubAgentByTab, type SubAgentRow } from '../db/repos/sub-agents';

/** The row that makes this tab a sub-agent; undefined for any other tab. Reads the database only,
 * so the turn pipeline can ask it too. */
export function subAgentOf(subChatId: string): SubAgentRow | undefined {
  return getSubAgentByTab(getDatabase(), subChatId);
}

export const isSubAgent = (subChatId: string): boolean => subAgentOf(subChatId) !== undefined;
