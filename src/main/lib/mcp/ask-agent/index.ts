import log from 'electron-log';
import { z } from 'zod';
import { aiProvider } from '../../../../shared/lib/ai-providers';
import type { SubAgentReading } from '../../../../shared/types/sub-agents';
import { getDatabase } from '../../db';
import { getChatById } from '../../db/repos/chats';
import { type SubAgentRow, updateSubAgent } from '../../db/repos/sub-agents';
import type { BrowserToolContext } from '../browser-tools/runtime';
import { artifactToolResult, type McpToolResult, toolResult } from '../tool-result';
import { listProviders } from './agents';
import {
  type AgentToolDeps,
  type AgentToolEnv,
  askAgent,
  DEFAULT_DEPS,
  notYours,
  ownSubAgent,
} from './ask';
import { type AgentToolName, schemas } from './definition';
import { handOverPictures } from './pictures';

export { isAgentTool } from './definition';

const STILL_WORKING =
  'It is not done yet. End your turn: you will be woken when the job is over. Do not keep checking.';
/** Without it the bot sent the owner to another chat for a card they had in front of them. */
const ON_A_CARD =
  'Something of it waits for the owner on a card. They see that card already, in this chat and anywhere else in Frink, so do not send them to another chat. Only its own button counts, not a yes in words.';
const NEEDS_PERMISSION = `${ON_A_CARD} Tell them so in a few words, then end your turn: you will be woken when the job is over.`;

async function listAgents({ ctx, deps }: AgentToolEnv): Promise<McpToolResult> {
  const engine = await deps.engine();
  const [agents, started] = await Promise.all([
    listProviders(deps.lookups),
    engine.listSubAgents(ctx.subChatId),
  ]);
  const subAgents = started.map(({ id, agent, model, title, state, problem }) => ({
    id,
    agent,
    model,
    title,
    state,
    ...(problem && { problem }),
  }));
  return artifactToolResult({ agents, subAgents });
}

/** Gives the parent what came of a job that is over. */
async function handOver(
  { ctx, deps }: AgentToolEnv,
  row: SubAgentRow,
  reading: SubAgentReading,
): Promise<McpToolResult> {
  const { state, answer, files, problem, picturesShown } = reading;
  const chat = await getChatById(getDatabase(), row.chatId);
  const madeBy = aiProvider(chat?.provider)?.longName ?? 'A sub-agent';
  const sender = { id: row.id, madeBy };
  const given = await handOverPictures(ctx, deps.publish, sender, reading);
  // Only while this job is its newest: the next one has pictures of its own to show.
  if (given.shown && !picturesShown && state !== 'needs_permission') {
    updateSubAgent(getDatabase(), row.id, { picturesShown: true }, state);
  }
  const note = [...(reading.isAsking ? [ON_A_CARD] : []), ...given.notes].join(' ');
  return artifactToolResult(
    {
      state,
      answer,
      pictures: given.paths,
      files,
      ...(problem && { problem }),
      ...(note && { note }),
    },
    given.images,
  );
}

async function checkAgent(
  { id, wait_seconds: waitSeconds = 0 }: z.output<typeof schemas.check_agent>,
  env: AgentToolEnv,
): Promise<McpToolResult> {
  const { ctx, deps } = env;
  const row = ownSubAgent(ctx, id);
  if (!row) return toolResult(notYours(id), true);
  const engine = await deps.engine();
  const reading = await engine.readSubAgent(ctx, id, { waitSeconds, signal: ctx.abortSignal });
  if ('refused' in reading) return toolResult(reading.refused, true);
  const { state } = reading;
  if (state !== 'working' && state !== 'needs_permission') return handOver(env, row, reading);
  const next = state === 'working' ? STILL_WORKING : NEEDS_PERMISSION;
  return artifactToolResult({ state, answer: '', pictures: [], files: [], next });
}

async function stopAgent(id: string, { ctx, deps }: AgentToolEnv): Promise<McpToolResult> {
  if (!ownSubAgent(ctx, id)) return toolResult(notYours(id), true);
  const stopped = await (await deps.engine()).stopSubAgent(ctx, id);
  return 'refused' in stopped ? toolResult(stopped.refused, true) : artifactToolResult(stopped);
}

async function withInput<S extends z.ZodType>(
  schema: S,
  args: Record<string, unknown>,
  run: (input: z.output<S>) => Promise<McpToolResult>,
): Promise<McpToolResult> {
  const parsed = schema.safeParse(args);
  if (parsed.success) return run(parsed.data);
  return toolResult(`Invalid arguments: ${z.prettifyError(parsed.error)}`, true);
}

function run(name: AgentToolName, args: Record<string, unknown>, env: AgentToolEnv) {
  switch (name) {
    case 'list_agents':
      return withInput(schemas.list_agents, args, () => listAgents(env));
    case 'ask_agent':
      return withInput(schemas.ask_agent, args, (input) => askAgent(input, env));
    case 'check_agent':
      return withInput(schemas.check_agent, args, (input) => checkAgent(input, env));
    case 'stop_agent':
      return withInput(schemas.stop_agent, args, ({ id }) => stopAgent(id, env));
  }
}

/** Runs one of the four sub-agent tools. The tool server keeps sub-agents and the bot's jobs out. */
export async function callAgentTool(
  name: AgentToolName,
  args: Record<string, unknown>,
  ctx: BrowserToolContext | null,
  deps: AgentToolDeps = DEFAULT_DEPS,
): Promise<McpToolResult> {
  if (!ctx) return toolResult(`${name} needs a live chat turn.`, true);
  if (ctx.isFlowDrivenTurn) {
    return toolResult('Sub-agents cannot be used in a Flow. Do the job yourself.', true);
  }
  try {
    return await run(name, args, { ctx, deps });
  } catch (error) {
    log.warn(`[${name}] failed:`, error);
    const message = error instanceof Error ? error.message : String(error);
    return toolResult(`That did not work: ${message}`, true);
  }
}
