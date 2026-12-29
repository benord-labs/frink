import { aiProvider } from '../ai-providers';
import type { SubAgentState } from '../../types/sub-agents';

/** A sub-agent's provider as people know it, such as "Codex". */
export const subAgentName = (agent: string): string => aiProvider(agent)?.longName ?? agent;

const STATE_LABEL: Record<SubAgentState, string> = {
  working: 'Working',
  needs_permission: 'Needs your OK',
  done: 'Done',
  failed: 'Failed',
  stopped: 'Stopped',
  cut_off: 'Cut off',
};

/** How it stands, with the reason when it did not get to the end: "Failed: Codex is not signed in." */
export function subAgentStateLine(state: SubAgentState, problem?: string | null): string {
  // A newer computer may send a phone a state it does not know.
  const label = STATE_LABEL[state] ?? 'Changed';
  const isOpen = state === 'working' || state === 'needs_permission';
  return problem && !isOpen ? `${label}: ${problem}` : label;
}

const NEWS: Record<SubAgentState, string> = {
  working: 'is working',
  needs_permission: 'needs your OK',
  done: 'finished',
  failed: 'couldn’t finish',
  stopped: 'was stopped',
  cut_off: 'was cut off',
};

/** The line that says it ended, such as "Codex finished: Clean desk photo". `name` is its provider's. */
export const subAgentNewsLine = (name: string, state: SubAgentState, title: string): string =>
  `${name} ${NEWS[state] ?? 'has news'}: ${title}`;
