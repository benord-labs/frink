/** What the status row waits on: the held snapshot (the Stop hook's view, which alone ends a wait)
 * reconciled with main's agent record, which sees every phase. */

import type { WakeHoldItem, WakeHoldState } from '../../../shared/types/wake-hold';
import type { AgentActivity } from '../../../shared/types/wake-hold/agent-activity';

const SCHEDULED_WAKE_LABEL = 'Scheduled wake';

const KIND_LABELS = new Map<string, string>([
  ['agent', 'Agent'],
  ['workflow', 'Workflow'],
  ['command', 'Command'],
  ['watcher', 'Monitor'],
]);

/** Stands in when a held wait's tasks have all ended but its settling wake has not run: the row
 * keeps its Stop without listing finished work. */
const FINISHING_UP: WakeHoldItem = {
  id: 'finishing-up',
  label: 'Background task',
  description: 'Finishing up',
  stoppable: false,
};

function isLive(agent: AgentActivity): boolean {
  return agent.status === 'running' || agent.status === 'paused' || agent.status === 'queued';
}

/** A task only the record knows (started since the last snapshot) has no stop route of its own yet:
 * main's per-item stop addresses its snapshot. */
function recordItem(agent: AgentActivity): WakeHoldItem {
  return {
    id: agent.id,
    label: KIND_LABELS.get(agent.kind) ?? 'Background task',
    description: agent.title,
    stoppable: false,
  };
}

/** Held: the snapshot minus what the record says ended, plus live work it hasn't caught up with; a
 * held, idle chat never comes back empty (its Stop is the wait's only exit). Unheld: only mid-turn. */
export function backgroundWorkItems(
  hold: WakeHoldState | null,
  agents: readonly AgentActivity[] | null,
  isTurnActive: boolean,
): WakeHoldItem[] {
  const base = hold?.waitingOn ?? [];
  if (!hold && !isTurnActive) return [];
  if (!agents) return base;
  const known = new Map(agents.map((agent) => [agent.id, agent]));
  const kept = base.filter((item) => {
    if (item.label === SCHEDULED_WAKE_LABEL) return true;
    const agent = known.get(item.id);
    return !agent || isLive(agent);
  });
  const listed = new Set(base.map((item) => item.id));
  const added = agents
    .filter((agent) => !agent.parentId && isLive(agent) && !listed.has(agent.id))
    .map(recordItem);
  const items = [...kept, ...added];
  return items.length === 0 && hold && !isTurnActive ? [FINISHING_UP] : items;
}
