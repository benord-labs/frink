import { join } from 'node:path';
import type { Above, Job } from './cases';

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
  const { setHomeTools } = await load(root, 'bot/home/registry.ts');
  const { botToolList } = await load(root, 'bot/tools.ts');
  const subChatId = 'eval-chat';
  setHomeTools({ subChatId, tools: HOME_TOOLS });
  const everyChat = await buildFrinkSystemPromptAppend({ cwd: emptyFolder, leaveFlowsOut: true });
  return {
    prompt: [serverInstructions(), everyChat, homeInstructions('Pip', '')].join('\n\n'),
    tools: botToolList(subChatId, await readBaseTools(root)),
  };
}

/** Puts what the chat had above a message with it, and the note Frink sends the bot of that. */
export async function readAbove(root: string) {
  const { freshDb } = await load(root, 'db/test-utils/fresh-db.ts');
  const { botHost } = await load(root, 'bot/host.ts');
  const { insertJob } = await load(root, 'bot/store.ts');
  const { readShownAbove } = await load(root, 'bot/home/shown/index.ts');
  const from = { sourceKind: 'app', sourceId: 'market', sourceName: 'Market', state: 'done' };
  const none = { instructions: '', data: null, apps: [], sites: [], files: [] };
  return ({ botSaid, shown }: Above, ask: string): string => {
    const db = freshDb();
    botHost.getDatabase = () => db;
    const start = Date.now() - shown.length * 60_000;
    for (const [i, job] of shown.entries()) {
      const at = start + i * 60_000;
      insertJob(db, { ...from, ...none, ...job, key: String(i), createdAt: at, endedAt: at });
    }
    const { note } = readShownAbove(true);
    return `Your last message to me was: "${botSaid}"\n\n${ask}\n\n<system-reminder>\n${note}\n</system-reminder>`;
  };
}

type ToldInJob = Told & {
  message: (job: Job) => string;
  /** One message of each kind a job can be sent, the same on every computer and at any time. */
  kinds: string[];
};

/** In a job it does by itself, out of sight, and what it is sent to begin one. */
export async function readJob(root: string): Promise<ToldInJob> {
  const { botPrompt, jobMessage, lookEnds, ON_NEWS, REPEATS } = await load(root, 'bot/prompt.ts');
  const { openBotScope } = await load(root, 'bot/scope.ts');
  const { botToolList } = await load(root, 'bot/tools.ts');
  const { localTime } = await load(root, 'bot/when.ts');
  const scope = { subChatId: 'eval-job', apps: [], sites: new Set(), lookAgain: () => '' };
  openBotScope(scope);
  const from = { sourceKind: 'routine', sourceId: 'eval', sourceName: 'Lamp', key: 'eval' };
  const fresh = { summary: null, reply: null, says: null, data: null, apps: [], files: [] };
  const plain = { ...from, ...fresh, title: 'Lamp', instructions: 'Look.', sites: [] };
  const question = { id: 'q1', question: 'Buy it?', about: 'lamp' };
  const apps = [{ appId: 'shop', tools: null }];
  const at = Date.UTC(2027, 0, 1);
  const steady = (message: string) =>
    message.replaceAll(localTime(at), 'NOW').replaceAll(/ nonce="\w+"/g, '');
  return {
    prompt: botPrompt(''),
    tools: botToolList(scope.subChatId, await readBaseTools(root)),
    message: ({ title, task, note, sites }) => {
      const text = { title, sourceName: title, instructions: task + REPEATS, data: note, sites };
      return jobMessage({ ...plain, ...text }, [], Date.now());
    },
    kinds: [
      {
        instructions: REPEATS,
        data: 'Note',
        sites: ['https://shop.example'],
        files: ['a.png'],
        apps,
      },
      { key: 'news:1', instructions: ON_NEWS, says: 'Sold', data: 'Lamp', sites: 'any' },
      { key: 'own:look:1:0', instructions: lookEnds(1), sites: ['https://shop.example'] },
      { key: 'own:look:9:0', instructions: lookEnds(9), sites: 'any' },
      { summary: 'The site did not load.' },
      { reply: 'Yes', ask: 'question' },
      { reply: 'Done', ask: 'sign_in' },
    ].map((job) => steady(jobMessage({ ...plain, ...job }, [question], at, ['It was 52 pounds.']))),
  };
}
