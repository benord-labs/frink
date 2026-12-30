import type { McpToolResult } from '../../mcp/tool-result';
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

/** What the bot's chat with its owner has besides everything an ordinary chat has. The tool server
 * and the agent's launch ask here, so this file loads no other part of Frink. */
export type HomeTools = {
  subChatId: string;
  prompt: () => string;
  tools: { name: string; description: string; inputSchema: object }[];
  /** What the chat showed the owner since the model was last told; null when there is nothing new. */
  shownAbove: (isNewSession: boolean) => ShownAbove | null;
  /** A message was sent to the chat, or into the reply it is writing. */
  heard: (message: HomeMessage) => void;
  /** Null for a tool that is not one of these. */
  call: (call: ToolCall) => Promise<McpToolResult> | null;
};

let current: HomeTools | null = null;

export function setHomeTools(tools: HomeTools | null): void {
  current = tools;
}

export const homeTools = (subChatId: string | undefined): HomeTools | null =>
  current !== null && current.subChatId === subChatId ? current : null;

/** Tells the bot of a message to a chat, if that chat is its own. */
export const tellBot = (subChatId: string, message: HomeMessage): void =>
  homeTools(subChatId)?.heard(message);

/** For a message the owner sends to a chat; null in any chat but the bot's own. */
export const shownAbove = (subChatId: string, isNewSession: boolean): ShownAbove | null =>
  homeTools(subChatId)?.shownAbove(isNewSession) ?? null;

/** What the chat's instructions end with; nothing for any other chat. */
export function homePrompt(subChatId: string): string {
  const home = homeTools(subChatId);
  return home ? `\n\n${home.prompt()}` : '';
}
