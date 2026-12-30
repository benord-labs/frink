import { USE_YOUR_TOOLS } from '../../agent-runner/guidance';
import { botScope } from '../../bot/scope';
import { isSubAgent } from '../../sub-agents/lookup';
import { SERVER_INSTRUCTIONS } from '../browser-tools';
import { isKeptFromSubAgents } from '../dynamic-chat-tool-catalog';
import { SHOW_PICTURES_HINT } from '../show-pictures/definition';
import { type McpToolResult, toolResult } from '../tool-result';
import { ASK_AGENT_HINT } from './definition';

// What Frink's server gives a chat, by whether that chat is a sub-agent.

export const isSubAgentTab = (subChatId?: string): boolean => !!subChatId && isSubAgent(subChatId);

/** The answer to a sub-agent that calls a tool kept from it; null for any other call. */
export function refuseToSubAgent(tool: string, subChatId?: string): McpToolResult | null {
  if (!isKeptFromSubAgents(tool) || !isSubAgentTab(subChatId)) return null;
  return toolResult(
    `A sub-agent cannot use ${tool}. Do your one job here, and put what you need in your answer.`,
    true,
  );
}

/** None for the bot's jobs, which are told everything themselves. */
export function serverInstructions(subChatId?: string): string | undefined {
  if (botScope(subChatId ?? '')) return undefined;
  const hint = isSubAgentTab(subChatId) ? '' : ASK_AGENT_HINT;
  return [USE_YOUR_TOOLS, SERVER_INSTRUCTIONS, SHOW_PICTURES_HINT, hint].filter(Boolean).join('\n');
}
