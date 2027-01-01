import { join } from 'node:path';

type Tool = { name: string; description?: string; inputSchema: unknown };
export type Told = { prompt: string; tools: Tool[] };

/** What the bot is told in its own chat, read from the source in `root` and never from a copy. */
export async function readTold(root: string, emptyFolder: string): Promise<Told> {
  const load = (file: string) => import(join(root, 'src/main/lib', file));
  const { buildFrinkSystemPromptAppend } = await load('frink-system-prompt.ts');
  const { homeInstructions } = await load('bot/home/prompt.ts');
  const { serverInstructions } = await load('mcp/ask-agent/access.ts');
  const { getRuntimeBaseTools } = await load('mcp/dynamic-chat-tool-catalog.ts');
  const { BROWSER_TOOL_DEFINITIONS } = await load('mcp/browser-tools/schemas.ts');
  const { HOME_TOOLS } = await load('bot/home/tools/schemas.ts');
  const everyChat = await buildFrinkSystemPromptAppend({ cwd: emptyFolder, leaveFlowsOut: true });
  const base: Tool[] = getRuntimeBaseTools(false);
  return {
    prompt: [serverInstructions(), everyChat, homeInstructions('Pip', '')].join('\n\n'),
    tools: [
      ...base.filter(({ name }) => name !== 'requestSwitchProject'),
      ...BROWSER_TOOL_DEFINITIONS,
      ...HOME_TOOLS,
    ],
  };
}
