import { eq } from 'drizzle-orm';
import { aiProvider, isInstalledAgent } from '../../../shared/lib/ai-providers';
import { FRINK_MCP_KEY } from '../../../shared/lib/mcp-tool-name';
import { botEnv, NO_FILE_MENTIONS } from '../bot/home/registry';
import { getDatabase } from '../db';
import { chats } from '../db/schema';
import { isSubAgent, subAgentOf } from './lookup';

// Read by the turn pipeline, so it loads nothing but the database.

/** Codex features that reach the owner's own services, which its server list does not hold. */
const CODEX_OFF = ['--disable', 'apps', '--disable', 'plugins'];

/** Whether this tab is a sub-agent of a chat whose own agent only has Frink's tools: it must not
 * reach more of the owner's services than the chat it works for. */
function hasOnlyFrink(subChatId: string): boolean {
  const row = subAgentOf(subChatId);
  if (!row) return false;
  const parent = getDatabase()
    .select({ provider: chats.provider })
    .from(chats)
    .where(eq(chats.id, row.parentChatId))
    .get();
  return isInstalledAgent(aiProvider(parent?.provider));
}

/** The tool servers a turn gets: only Frink's own for such a sub-agent, else all of them. */
export function withinParent<T>(
  subChatId: string,
  servers: Record<string, T> | undefined,
): Record<string, T> | undefined {
  if (!servers || !hasOnlyFrink(subChatId)) return servers;
  return Object.fromEntries(Object.entries(servers).filter(([name]) => name === FRINK_MCP_KEY));
}

/** Launch options of a Claude sub-agent. It never plans by itself: its plan would wait for a yes that
 * nobody knows to give. `strictMcpConfig` keeps Claude from adding servers of a project or a plugin. */
export function claudeWithinParent(subChatId: string) {
  if (!isSubAgent(subChatId)) return {};
  return {
    disallowedTools: ['EnterPlanMode'],
    ...(hasOnlyFrink(subChatId) && { strictMcpConfig: true }),
  };
}

/** What Claude is started with besides what any chat has. A sub-agent's message is written by an
 * agent, which may quote a stranger in it. */
export const launchEnv = (subChatId: string) =>
  isSubAgent(subChatId) ? NO_FILE_MENTIONS : botEnv(subChatId);

export const codexWithinParent = (subChatId: string): string[] | undefined =>
  hasOnlyFrink(subChatId) ? CODEX_OFF : undefined;
