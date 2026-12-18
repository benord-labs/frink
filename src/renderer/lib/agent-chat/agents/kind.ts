/** What kind of thing an item of the agent tabs is, as its tile shows it: one glyph per kind, with
 * an agent's own role said in words beside its title. */

import type {
  AgentActivity,
  AgentActivityKind,
} from '../../../../shared/types/wake-hold/agent-activity';
import type { DisplayState } from './display-state';

/** The word for each kind of item. */
export const KIND_NOUN: Record<AgentActivityKind, string> = {
  agent: 'agent',
  'workflow-agent': 'agent',
  workflow: 'workflow',
  command: 'command',
  watcher: 'monitor',
  'background-task': 'task',
};

/** A finished item reads as just finished, with a green check, for this long. */
const FRESH_MS = 10 * 60_000;

export type TileLook = { kind: AgentActivityKind; state?: DisplayState; fresh?: boolean };

/** Everything an item's tile shows: its kind and how it is doing. */
export function tileOf(entry: AgentActivity, state: DisplayState, now: number): TileLook {
  const fresh = state === 'done' && now - (entry.endedAt ?? 0) <= FRESH_MS;
  return { kind: entry.kind, state, fresh };
}
