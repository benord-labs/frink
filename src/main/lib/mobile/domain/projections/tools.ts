import type { MobileMessagePart } from '../../../../../shared/types/remote/mobile';
import { record, text } from '../context';
import { answeredOfStep } from './answered';
import { type AgentsByChat, agentOfStep } from './sub-agents';

export type StreamStatus = 'active' | 'held' | 'settling' | 'settled' | 'error';
/** What is read of a tool call; each field is checked where it is read. */
type ToolCall = {
  type?: unknown;
  toolName?: unknown;
  toolCallId?: unknown;
  state?: unknown;
  input?: unknown;
  output?: unknown;
  result?: unknown;
  error?: unknown;
  errorText?: unknown;
};
type ToolState = Extract<MobileMessagePart, { type: 'tool' }>['state'];

// An unfinished tool call takes its state from the stream that owns it; any other stream state
// leaves the outcome genuinely unknown.
const unfinishedToolStates: Partial<Record<StreamStatus, ToolState>> = {
  active: 'running',
  settled: 'interrupted',
  error: 'interrupted',
};

function toolState(part: ToolCall, streamStatus?: StreamStatus): ToolState {
  if (part.state === 'output-error') return 'failed';
  if (part.state === 'output-available')
    return record(part.output).success === false ? 'failed' : 'completed';
  if (part.state !== 'input-available' && part.state !== 'input-streaming') return 'unknown';
  return (streamStatus && unfinishedToolStates[streamStatus]) || 'unknown';
}

/** What a chat's steps are read with, besides the steps themselves. */
export type StepsAround = {
  status?: StreamStatus;
  agents?: AgentsByChat;
  /** The steps whose subagent still works, which goes on after the step itself is over. */
  working?: ReadonlySet<string>;
};

export function projectTool(
  part: ToolCall,
  id: string,
  { status, agents, working }: StepsAround = {},
): MobileMessagePart[] {
  const name = text(part.toolName, String(part.type).slice(5)).trim();
  if (!name) return [];
  const agent = agents && agentOfStep(name, part, agents);
  const answered = answeredOfStep(name, part);
  const state = toolState(part, status);
  const isWorking = state !== 'failed' && working?.has(text(part.toolCallId));
  return [
    {
      type: 'tool',
      id: text(part.toolCallId).trim() || id,
      name,
      state: isWorking ? 'running' : state,
      ...(agent && { agent }),
      ...(answered && { answered }),
    },
  ];
}
