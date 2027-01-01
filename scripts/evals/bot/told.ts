import { join } from 'node:path';
import type { Job } from './cases';

// What the bot is told, read from the source in `root` and never from a copy.

type Tool = { name: string; description?: string; inputSchema: unknown };
export type Told = { prompt: string; tools: Tool[] };

const load = (root: string, file: string) => import(join(root, 'src/main/lib', file));

async function readBaseTools(root: string): Promise<Tool[]> {
  const { getRuntimeBaseTools } = await load(root, 'mcp/dynamic-chat-tool-catalog.ts');
  const { BROWSER_TOOL_DEFINITIONS } = await load(root, 'mcp/browser-tools/schemas.ts');
  return [...getRuntimeBaseTools(false), ...BROWSER_TOOL_DEFINITIONS];
}

/** In its own chat with the owner. */
export async function readChat(root: string, emptyFolder: string): Promise<Told> {
  const { buildFrinkSystemPromptAppend } = await load(root, 'frink-system-prompt.ts');
  const { homeInstructions } = await load(root, 'bot/home/prompt.ts');
  const { serverInstructions } = await load(root, 'mcp/ask-agent/access.ts');
  const { HOME_TOOLS } = await load(root, 'bot/home/tools/schemas.ts');
  const everyChat = await buildFrinkSystemPromptAppend({ cwd: emptyFolder, leaveFlowsOut: true });
  const base = await readBaseTools(root);
  return {
    prompt: [serverInstructions(), everyChat, homeInstructions('Pip', '')].join('\n\n'),
    tools: [...base.filter(({ name }) => name !== 'requestSwitchProject'), ...HOME_TOOLS],
  };
}

/** In a job it does by itself, out of sight, and what it is sent to begin one. */
export async function readJob(root: string): Promise<Told & { message: (job: Job) => string }> {
  const { botPrompt, jobMessage, REPEATS } = await load(root, 'bot/prompt.ts');
  const { openBotScope } = await load(root, 'bot/scope.ts');
  const { botToolList } = await load(root, 'bot/tools.ts');
  const scope = { subChatId: 'eval-job', apps: [], sites: new Set(), lookAgain: () => '' };
  openBotScope(scope);
  return {
    prompt: botPrompt(''),
    tools: botToolList(scope.subChatId, await readBaseTools(root)),
    message: ({ title, task, note, sites }) => {
      const from = { sourceKind: 'routine', sourceId: 'eval', sourceName: title, key: 'eval' };
      const text = { title, instructions: task + REPEATS, data: note };
      const fresh = { summary: null, reply: null, says: null, apps: [], files: [], sites };
      return jobMessage({ ...from, ...text, ...fresh }, [], Date.now());
    },
  };
}
