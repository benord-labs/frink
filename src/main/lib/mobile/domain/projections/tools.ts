import type { MobileMessagePart } from '../../../../../shared/types/remote/mobile';
import { record, text } from '../context';
import { type AgentsByChat, agentOfStep } from './sub-agents';

export type StreamStatus = 'active' | 'held' | 'settling' | 'settled' | 'error';
/** What is read of a tool call; each field is checked where it is read. */
type ToolCall = {
  type?: unknown;
  toolName?: unknown;
  toolCallId?: unknown;
  state?: unknown;
  output?: unknown;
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

export function projectTool(
  part: ToolCall,
  id: string,
  streamStatus?: StreamStatus,
  agents?: AgentsByChat,
): MobileMessagePart[] {
  const name = text(part.toolName, String(part.type).slice(5)).trim();
  if (!name) return [];
  const agent = agents && agentOfStep(name, part, agents);
  return [
    {
      type: 'tool',
      id: text(part.toolCallId).trim() || id,
      name,
      state: toolState(part, streamStatus),
      ...(agent && { agent }),
    },
  ];
}
