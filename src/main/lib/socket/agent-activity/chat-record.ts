/** The per-sub-chat state the agent record folds frames into, and helpers both folders share. */

import type {
  AgentActivity,
  AgentActivityStep,
} from '../../../../shared/types/wake-hold/agent-activity';

/** An Agent call seen before its task started: what only the call says (its name and prompt). */
type PendingCall = { name?: string; title?: string; prompt?: string };
export type InFlight = AgentActivityStep & { since: number };

export type ChatRecord = {
  chatId: string | null;
  /** Bumped on every change, so a late boot pull can never replace a newer push. */
  rev: number;
  /** Insertion order is spawn order, which the list keeps so rows never jump. */
  agents: Map<string, AgentActivity>;
  /** The tool call that started a task → its id: how a sub-agent's frames find their agent. */
  byToolUse: Map<string, string>;
  calls: Map<string, PendingCall>;
  /** Agent id → its tool calls in flight; one message can start several at once. */
  inFlight: Map<string, Map<string, InFlight>>;
  /** The main agent's SendMessage calls awaiting their result → the agent they address. */
  relays: Map<string, string>;
  /** Tasks the Stop hook judged finished followers: never shown. */
  ignored: Set<string>;
  /** Agents whose latest tool call ends their turn: nothing handed to them now is ever read. */
  finishing: Set<string>;
  /** Open permission cards → the agent that asked for each. */
  requests: Map<string, string>;
};

export type Change = 'none' | 'quiet' | 'urgent';

/** An empty id names nothing. */
export const id = (value: string | null | undefined): string | undefined => value || undefined;

/** The agent a sub-agent frame belongs to, by the tool call that started it. */
export function agentOf(
  chat: ChatRecord,
  parentToolUseId: string | null | undefined,
): AgentActivity | undefined {
  const taskId = chat.byToolUse.get(parentToolUseId ?? '');
  return taskId ? chat.agents.get(taskId) : undefined;
}

export function depthUnder(chat: ChatRecord, parentId: string | undefined): number {
  const parent = parentId ? chat.agents.get(parentId) : undefined;
  return parent ? parent.depth + 1 : 0;
}

export function inFlightOf(chat: ChatRecord, agent: AgentActivity): Map<string, InFlight> {
  let calls = chat.inFlight.get(agent.id);
  if (!calls) {
    calls = new Map();
    chat.inFlight.set(agent.id, calls);
  }
  return calls;
}

/** Shows the most recently started call in flight, keeping its last heartbeat; null clears all. */
export function setInFlight(
  chat: ChatRecord,
  agent: AgentActivity,
  calls: Map<string, InFlight> | null,
): void {
  const latest = calls ? [...calls.values()].at(-1) : undefined;
  if (!latest) {
    chat.inFlight.delete(agent.id);
    agent.tool = null;
    return;
  }
  const beat = agent.tool?.lastBeatAt;
  agent.tool = beat === undefined ? { ...latest } : { ...latest, lastBeatAt: beat };
}
