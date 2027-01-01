import type { CanUseTool } from '@anthropic-ai/claude-agent-sdk';
import { FRINK_MCP_KEY } from '../../../../shared/lib/mcp-tool-name';
import type { McpToolResult } from '../../mcp/tool-result';
import type { FrinkMcpServerConfig } from '../../mcp/types';
import { botScope, botServers, isAppServer } from '../scope';
import type { ToolCall } from '../tools';

type HomeMessage = {
  id: string;
  role: 'user';
  parts: { type: string; text?: string }[];
  metadata?: object;
};

/** What the chat shows above the owner's message besides messages. It goes with that message, apart
 * from their words; `given` is for once the model has it. */
export type ShownAbove = { note: string; given: () => void };

export type ToolInput = Parameters<CanUseTool>[1];

/** What a turn may use that the owner did not write for. */
export type TurnLimit = {
  /** Why a call may not run now; null when it may. */
  refuse: (tool: string, input: ToolInput) => Promise<string | null>;
  /** Addresses a search found, which may be opened from then on. */
  saw: (addresses: string[]) => void;
};

/** What the bot's chat with its owner has besides everything an ordinary chat has. The tool server
 * and the agent's launch ask here, so this file loads no other part of Frink. */
export type HomeTools = {
  subChatId: string;
  prompt: () => string;
  tools: { name: string; description: string; inputSchema: object }[];
  /** What the chat showed the owner since the model was last told, or for a turn with limits what it is
   * for; null when there is nothing. */
  shownAbove: (isNewSession: boolean, isLimited: boolean) => ShownAbove | null;
  /** Asked once as each turn starts; null for a turn without limits. */
  limit: () => TurnLimit | null;
  /** A message was sent to the chat, or into the reply it is writing. */
  heard: (message: HomeMessage) => void;
  /** Null for a tool that is not one of these. */
  call: (call: ToolCall) => Promise<McpToolResult> | null;
};

let current: HomeTools | null = null;
let hasLimits = false;

export function setHomeTools(tools: HomeTools | null): void {
  current = tools;
  if (!tools) hasLimits = false;
}

export const homeTools = (subChatId: string | undefined): HomeTools | null =>
  current !== null && current.subChatId === subChatId ? current : null;

/** The room the chat has, in tokens. It never ends, and after a long break all of it is read anew.
 * Claude sums it up about 33,000 before the end: with less room it would do so many times a day. */
const CHAT_ROOM = '200000';

/** Claude's own tools in the bot's chat. The rest, such as those for worktrees, plans and teams, are
 * for work it gives to a sub-agent, and their descriptions are the largest part of an empty chat. */
const CLAUDE_TOOLS = [
  'AskUserQuestion',
  'Bash',
  'Edit',
  'Read',
  'TaskStop',
  'ToolSearch',
  'WebFetch',
  'WebSearch',
  'Write',
];

/** The tool servers a chat connects to. The bot's own has the owner's apps and the services they
 * connected in Frink. It never ends, so work with any other server is for a sub-agent. */
export function serversFor<T extends { managedBy?: FrinkMcpServerConfig['managedBy'] }>(
  subChatId: string,
  servers: Record<string, T> | undefined,
): Record<string, T> | undefined {
  if (!servers || !homeTools(subChatId)) return botServers(subChatId, servers);
  return Object.fromEntries(
    Object.entries(servers).filter(
      ([name, { managedBy }]) =>
        name === FRINK_MCP_KEY || isAppServer(name) || managedBy === 'vendor_plugin',
    ),
  );
}

/** Spawn options that keep the bot's own chat light; nothing for any other chat. */
export function homeSpawn(subChatId: string) {
  if (!homeTools(subChatId)) return {};
  return {
    tools: CLAUDE_TOOLS,
    strictMcpConfig: true,
    skills: [],
    agents: {},
    agentProgressSummaries: false,
  };
}

/** Claude would attach the file of an `@path` in a message, before any check of what it may read. These
 * messages can hold a stranger's words. A path the owner names is still read, with the Read tool. */
export const NO_FILE_MENTIONS = { CLAUDE_CODE_DISABLE_FILE_MENTIONS: '1' };
/** Claude's own timers end with it, so they would forget what `schedule` keeps. */
const HOME_ENV = {
  ...NO_FILE_MENTIONS,
  CLAUDE_CODE_AUTO_COMPACT_WINDOW: CHAT_ROOM,
  CLAUDE_CODE_DISABLE_CRON: '1',
};
const NO_ENV = {};

/** What Claude is started with in the bot's chats; nothing in any other. */
export function botEnv(subChatId: string) {
  if (botScope(subChatId)) return NO_FILE_MENTIONS;
  return homeTools(subChatId) ? HOME_ENV : NO_ENV;
}

/** Tells the bot of a message to a chat, if that chat is its own. */
export const tellBot = (subChatId: string, message: HomeMessage): void =>
  homeTools(subChatId)?.heard(message);

/** For a message to a chat, and the limits of the turn it starts; null in any chat but the bot's own. */
export const shownAbove = (
  subChatId: string,
  isNewSession: boolean,
  limit: TurnLimit | null = null,
): ShownAbove | null => homeTools(subChatId)?.shownAbove(isNewSession, limit !== null) ?? null;

/** Only Claude asks Frink before each tool, so only there can a turn be limited. */
export const ONLY_ON_CLAUDE =
  'What you give the bot in an app starts by itself only on Claude. Write to it here, or move this chat back to Claude.';

/** What the turn that starts now may use; null when it has no limits, as in any other chat. */
export function turnLimit(subChatId: string): TurnLimit | null {
  const home = homeTools(subChatId);
  if (!home) return null;
  const limit = home.limit();
  hasLimits = limit !== null;
  return limit;
}

/** Whether the bot's own chat is in a turn with limits, or had one last. A stranger's words may be in it. */
export const isLimitedTurn = (): boolean => hasLimits;

/** What the chat's instructions end with; nothing for any other chat. */
export function homePrompt(subChatId: string): string {
  const home = homeTools(subChatId);
  return home ? `\n\n${home.prompt()}` : '';
}
