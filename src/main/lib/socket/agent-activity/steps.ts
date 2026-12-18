/** Folds a running agent's own tool calls, tool heartbeats and the main agent's SendMessage relays
 * into its record entry. */

import type { SDKAssistantMessage, SDKToolProgressMessage } from '@anthropic-ai/claude-agent-sdk';
import { z } from 'zod';
import type { AgentActivity } from '../../../../shared/types/wake-hold/agent-activity';
import { agentOf, type Change, type ChatRecord, id, inFlightOf, setInFlight } from './chat-record';
import {
  isLive,
  MAX_PROMPT,
  stepOf,
  text,
  type ToolResultBlock,
  type ToolUse,
  toolInput,
  toolResults,
  toolUses,
  type UserFrame,
} from './frames';

const AGENT_TOOLS: ReadonlySet<string> = new Set(['Agent', 'Task']);
/** Tools that end an agent's turn: the model is not called again after them. */
export const END_TURN_TOOLS: ReadonlySet<string> = new Set([
  'StructuredOutput',
  'SubagentHandback',
]);

/** SendMessage's structured result: `success: false` when the agent is stopped or unknown. */
const RelayResultSchema = z.object({ success: z.boolean() });

/** Heartbeats prove a tool is still running; they never count as the agent's own activity. */
export function onToolProgress(
  chat: ChatRecord,
  frame: SDKToolProgressMessage,
  now: number,
): Change {
  let change: Change = 'none';
  const retry = frame.subagent_retry;
  const retrying = retry ? chat.agents.get(retry.agent_id) : undefined;
  if (retry && retrying && isLive(retrying.status)) {
    change = retrying.retry?.attempt === retry.attempt ? 'quiet' : 'urgent';
    retrying.retry = { attempt: retry.attempt, max: retry.max_retries };
  }
  const agent = agentOf(chat, frame.parent_tool_use_id) ?? chat.agents.get(frame.task_id ?? '');
  const toolUseId = id(frame.tool_use_id);
  const name = text(frame.tool_name);
  if (!agent || !isLive(agent.status) || !toolUseId || !name || agent.toolCallId === toolUseId) {
    return change;
  }
  const calls = inFlightOf(chat, agent);
  if (!calls.has(toolUseId)) {
    calls.set(toolUseId, { name, input: {}, since: now - frame.elapsed_time_seconds * 1000 });
  }
  setInFlight(chat, agent, calls);
  if (agent.tool) agent.tool.lastBeatAt = now;
  return change === 'urgent' ? change : 'quiet';
}

export function onAssistant(chat: ChatRecord, frame: SDKAssistantMessage, now: number): Change {
  const uses = toolUses(frame.message);
  const parentToolUseId = id(frame.parent_tool_use_id);
  noteCalls(chat, uses, parentToolUseId === undefined);
  if (!parentToolUseId) return 'none';
  const agent = chat.agents.get(frame.agent_id ?? '') ?? agentOf(chat, parentToolUseId);
  if (!agent || !isLive(agent.status)) return 'none';
  agent.lastActivityAt = now;
  if (uses.length === 0) return 'quiet';
  const calls = inFlightOf(chat, agent);
  for (const use of uses) calls.set(use.id, { ...stepOf(use.name, toolInput(use)), since: now });
  if (uses.some((use) => END_TURN_TOOLS.has(use.name))) chat.finishing.add(agent.id);
  setInFlight(chat, agent, calls);
  return 'quiet';
}

/** Agent calls at any depth leave their name and prompt for the task they start; the main agent's
 * SendMessage calls wait for their result to say whether the message got through. */
function noteCalls(chat: ChatRecord, uses: ToolUse[], root: boolean): void {
  for (const use of uses) {
    const input = toolInput(use);
    if (AGENT_TOOLS.has(use.name)) {
      chat.calls.set(use.id, {
        name: text(input.name),
        title: text(input.description),
        prompt: text(input.prompt, MAX_PROMPT),
      });
    }
    const to = root && use.name === 'SendMessage' ? text(input.to) : undefined;
    const target = to ? findAgent(chat, to) : undefined;
    if (target) chat.relays.set(use.id, target.id);
  }
}

function findAgent(chat: ChatRecord, address: string): AgentActivity | undefined {
  const direct = chat.agents.get(address);
  if (direct) return direct;
  return [...chat.agents.values()].find((entry) => entry.name === address);
}

export function onUser(chat: ChatRecord, frame: UserFrame, now: number): Change {
  const results = toolResults(frame.message);
  const parentToolUseId = id(frame.parent_tool_use_id);
  if (!parentToolUseId) return noteRelayResults(chat, frame, results, now);
  const agent = agentOf(chat, parentToolUseId);
  if (!agent || !isLive(agent.status)) return 'none';
  agent.lastActivityAt = now;
  const calls = chat.inFlight.get(agent.id);
  if (!calls) return 'quiet';
  for (const result of results) {
    const call = calls.get(result.id);
    if (!call) continue;
    agent.lastStep = { name: call.name, input: call.input };
    calls.delete(result.id);
  }
  setInFlight(chat, agent, calls);
  return 'quiet';
}

/** A relay counts only when the CLI accepted it: a stopped or unknown agent fails the call. */
function noteRelayResults(
  chat: ChatRecord,
  frame: UserFrame,
  results: ToolResultBlock[],
  now: number,
): Change {
  let change: Change = 'none';
  const refused = RelayResultSchema.safeParse(frame.tool_use_result).data?.success === false;
  for (const result of results) {
    const agentId = chat.relays.get(result.id);
    if (!agentId) continue;
    chat.relays.delete(result.id);
    const agent = chat.agents.get(agentId);
    if (!agent || result.isError || refused) continue;
    agent.lastRelayAt = now;
    change = 'urgent';
  }
  return change;
}
