import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { aiProvider } from '../../../../shared/lib/ai-providers';
import type { SubAgentLink } from '../../../../shared/types/sub-agents';
import { homeTools } from '../../bot/home/registry';
import { publishChatArtifact } from '../../chat-artifacts';
import { subChatArtifactsDir } from '../../chat-artifacts/store';
import { pastedDirFor } from '../../claude/pasted-files';
import { getDatabase } from '../../db';
import { getChatById } from '../../db/repos/chats';
import { listRealProjects } from '../../db/repos/projects';
import { getSubAgent, listSubAgentsInState, type SubAgentRow } from '../../db/repos/sub-agents';
import { checkUpload } from '../browser-tools/act-tools';
import { type BrowserToolContext, checkFileRead } from '../browser-tools/runtime';
import { artifactToolResult, type McpToolResult, toolResult } from '../tool-result';
import { AGENT_LOOKUPS, agentRefusal } from './agents';
import type { AskInput } from './definition';
import { copyFiles } from './files';

const WORKING_PER_CHAT = 3;
const WORKING_IN_ALL = 6;
const FILES_MINUTES = 4;

const SEND_WORDS = {
  use: 'send it to a sub-agent',
  ask: 'put a copy in the project folder, or in Documents, Desktop or Downloads if this chat has no project',
};

const WILL_BE_WOKEN =
  'It is at work now, and you will be woken when the job is over. Do what else you have to do, then end your turn. Do not wait for it or keep checking.';

type Engine = Pick<
  typeof import('../../sub-agents'),
  'startSubAgent' | 'followUp' | 'readSubAgent' | 'stopSubAgent' | 'listSubAgents'
>;

export const DEFAULT_DEPS = {
  // Lazy: the engine sends messages, and the send pipeline loads this tool server.
  engine: (): Promise<Engine> => import('../../sub-agents'),
  lookups: AGENT_LOOKUPS,
  filesMs: FILES_MINUTES * 60_000,
  artifactsDir: (subChatId: string) => subChatArtifactsDir(subChatId),
  attachedDir: (subChatId: string) => pastedDirFor(subChatId),
  checkFileRead: (ctx: BrowserToolContext, file: string) =>
    checkFileRead(ctx, file, 'Send this file to a sub-agent'),
  publish: publishChatArtifact,
};
export type AgentToolDeps = typeof DEFAULT_DEPS;
/** The turn that calls, and what the tools reach outside this folder. */
export type AgentToolEnv = { ctx: BrowserToolContext; deps: AgentToolDeps };

type Refused = { refused: string };

const refuse = (message: string) => toolResult(message, true);

/** The sub-agent this tab started under that id; undefined for any other id. */
export function ownSubAgent({ subChatId }: BrowserToolContext, id: string) {
  const row = getSubAgent(getDatabase(), id);
  return row?.parentSubChatId === subChatId ? row : undefined;
}

export const notYours = (id: string): string =>
  `This chat has no sub-agent ${id}. list_agents shows the ones it started.`;

function isPlanning({ mode, isPlanPhase }: BrowserToolContext): boolean {
  return mode === 'plan' || isPlanPhase?.() === true;
}

function tooMany(subChatId: string): string | null {
  const working = listSubAgentsInState(getDatabase(), 'working');
  if (working.filter((row) => row.parentSubChatId === subChatId).length >= WORKING_PER_CHAT) {
    return `${WORKING_PER_CHAT} sub-agents already work for this chat. End your turn: you are woken when one is done, and can ask again then.`;
  }
  if (working.length >= WORKING_IN_ALL) {
    return `${WORKING_IN_ALL} sub-agents already work across Frink, which is the most at once. Do the job yourself, or try again later.`;
  }
  return null;
}

/** Why no job may be given now, to anybody. */
function notNow(ctx: BrowserToolContext): string | null {
  if (ctx.abortSignal?.aborted) return 'This chat was stopped, so nobody was asked.';
  if (isPlanning(ctx)) {
    return 'Sub-agents cannot be asked in Plan mode. Put the job in your plan and ask once the plan is approved.';
  }
  return tooMany(ctx.subChatId);
}

function followUpRefusal(input: AskInput, id: string, row?: SubAgentRow): string | null {
  if (input.agent || input.model || input.title || input.project_id) {
    return 'With `id`, pass only `task`, `files` and `sending`: a sub-agent stays who it is and where it works. Leave out `id` to start a new one.';
  }
  if (!row) return notYours(id);
  if (row.state === 'working') {
    return 'That sub-agent is still at work. You are woken when it is done, and can give it the next job then. stop_agent stops it.';
  }
  return null;
}

async function projectRefusal(subChatId: string, projectId?: string): Promise<string | null> {
  if (!projectId) return null;
  if (!homeTools(subChatId)) {
    return "Only the bot's own chat can choose a project. Leave out `project_id`: a sub-agent works where this chat works.";
  }
  const projects = await listRealProjects(getDatabase());
  if (projects.some(({ id }) => id === projectId)) return null;
  return `There is no project ${projectId}. searchProjects gives the ids.`;
}

/** The bot always says it, so that a draft is never sent because nobody thought of it. */
function sendingRefusal(subChatId: string, sending: AskInput['sending']): string | null {
  const isBot = homeTools(subChatId) !== null;
  if (isBot === Boolean(sending)) return null;
  return isBot
    ? 'Say in `sending` what may happen to a message this job writes: draft, show or send. Nobody was asked yet.'
    : "Only the bot's own chat can set `sending`. Leave it out, and say in the task what may be sent.";
}

type Give = (engine: Engine, files: string[]) => Promise<SubAgentLink | Refused>;

function planFollowUp(input: AskInput, id: string, ctx: BrowserToolContext): Give | Refused {
  const { task, sending = null } = input;
  const refused =
    followUpRefusal(input, id, ownSubAgent(ctx, id)) ?? sendingRefusal(ctx.subChatId, input.sending);
  if (refused) return { refused };
  return (engine, files) => engine.followUp(ctx, { id, task, files, sending });
}

async function planStart(input: AskInput, { ctx, deps }: AgentToolEnv): Promise<Give | Refused> {
  const chat = await getChatById(getDatabase(), ctx.chatId);
  const agent = input.agent ?? aiProvider(chat?.provider)?.id;
  if (!chat || !agent) return { refused: 'Frink could not find this chat, so nobody was asked.' };
  const refused =
    sendingRefusal(ctx.subChatId, input.sending) ??
    (await projectRefusal(ctx.subChatId, input.project_id)) ??
    (await agentRefusal(deps.lookups, agent, input.model));
  if (refused) return { refused };
  const { task, model = null, title = null, project_id: projectId = null, sending = null } = input;
  return (engine, files) =>
    engine.startSubAgent(ctx, { task, agent, model, title, files, projectId, sending });
}

let last: Promise<unknown> = Promise.resolve();

/** Gives out jobs one after another, so that two at once cannot both take the last free place. */
function inTurn<T>(give: () => Promise<T>): Promise<T> {
  const mine = last.then(give);
  last = Promise.allSettled([mine]);
  return mine;
}

const isRefused = (value: object): value is Refused => 'refused' in value;

/** Copies the files, once this chat may read them, and gives the job with the copies. */
async function giveWithFiles(
  files: readonly string[],
  give: Give,
  { ctx, deps }: AgentToolEnv,
): Promise<SubAgentLink | Refused> {
  const limit = AbortSignal.timeout(deps.filesMs);
  const abortSignal = ctx.abortSignal ? AbortSignal.any([ctx.abortSignal, limit]) : limit;
  const checked = await checkUpload({ ...ctx, abortSignal }, deps, files, SEND_WORDS);
  if (limit.aborted) {
    return {
      refused: `The files were not allowed within ${FILES_MINUTES} minutes, so nobody was asked. Tell the user, and try again once they are back.`,
    };
  }
  if (isRefused(checked)) return checked;
  const folder = await mkdtemp(path.join(os.tmpdir(), 'frink-sub-agent-files-'));
  try {
    const copied = await copyFiles(checked.paths, folder, ctx.abortSignal);
    if (isRefused(copied)) return copied;
    const engine = await deps.engine();
    return await inTurn(async () => {
      const refused = notNow(ctx);
      return refused ? { refused } : give(engine, copied.copies);
    });
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/** Runs `ask_agent`: checks everything a job needs, gives it, and answers at once. */
export async function askAgent(input: AskInput, env: AgentToolEnv): Promise<McpToolResult> {
  const refused = notNow(env.ctx);
  if (refused) return refuse(refused);
  const give = input.id ? planFollowUp(input, input.id, env.ctx) : await planStart(input, env);
  if (typeof give !== 'function') return refuse(give.refused);
  const link = await giveWithFiles(input.files ?? [], give, env);
  if (isRefused(link)) return refuse(link.refused);
  return artifactToolResult({ ...link, state: 'working', next: WILL_BE_WOKEN });
}
