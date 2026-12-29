import { aiProvider } from '../../../../shared/lib/ai-providers';
import type { SubAgentState } from '../../../../shared/types/sub-agents';

/** A sub-agent's provider as people know it, such as "Codex". */
export const subAgentName = (agent: string): string => aiProvider(agent)?.longName ?? agent;

export const SUB_AGENT_STATE_LABEL: Record<SubAgentState, string> = {
  working: 'Working',
  needs_permission: 'Needs your OK',
  done: 'Done',
  failed: 'Failed',
  stopped: 'Stopped',
  cut_off: 'Cut off',
};

/** What follows its name in the line that says it ended. */
export const SUB_AGENT_NEWS: Record<SubAgentState, string> = {
  working: 'is working',
  needs_permission: 'needs your OK',
  done: 'finished',
  failed: 'couldn’t finish',
  stopped: 'was stopped',
  cut_off: 'was cut off',
};
