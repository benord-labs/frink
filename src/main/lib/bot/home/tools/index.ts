import { z } from 'zod';
import { type McpToolResult, toolResult } from '../../../mcp/tool-result';
import type { ToolCall } from '../../tools';
import { answer, setApp } from './asks';
import { theirChats } from './chats';
import { lookLater, ownLooks } from './looks';
import { type Input, type Name, schemas } from './schemas';
import { asCall } from '../own';
import { changeLook, forget, remember, replyTimes, showBeforeSending, sleep } from './self';
import { skip } from './skip';
import { schedule, stop, tasks, unschedule } from './tasks';

export { HOME_TOOLS } from './schemas';

type Runners = { [N in Name]: (input: Input<N>) => string | Promise<string> };
const RUN: Runners = {
  change_look: changeLook,
  sleep,
  reply_times: replyTimes,
  show_before_sending: showBeforeSending,
  remember,
  forget,
  schedule,
  look_later: lookLater,
  own_looks: ownLooks,
  unschedule,
  skip,
  tasks,
  their_chats: theirChats,
  stop,
  answer,
  set_app: setApp,
};

async function run<N extends Name>(name: N, args: ToolCall['arguments']): Promise<McpToolResult> {
  const parsed = schemas[name].safeParse(args ?? {});
  if (!parsed.success) return toolResult(z.prettifyError(parsed.error), true);
  try {
    // SAFETY: parsed by the schema of the same name.
    return toolResult(await asCall(() => RUN[name](parsed.data as Input<N>)));
  } catch (error) {
    // Refusals, addresses that are none, and what changed meanwhile are all said in plain words.
    return toolResult(error instanceof Error ? error.message : String(error), true);
  }
}

const isHomeTool = (name: string): name is Name => Object.hasOwn(schemas, name);

/** Runs one of the bot's own tools; null for a tool any chat has. */
export const callHomeTool = ({ name, arguments: args }: ToolCall): Promise<McpToolResult> | null =>
  isHomeTool(name) ? run(name, args) : null;
