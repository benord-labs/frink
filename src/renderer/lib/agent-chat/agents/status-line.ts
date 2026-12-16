/** The one sentence above the composer while a chat's agents, workflows or commands run: what is
 * going on at a glance, with the full picture one click away in the Agents tab. */

import type { WakeHoldItem } from '../../../../shared/types/wake-hold';
import { type AgentRow, type AgentSections, plural, workflowProgress } from './agent-rows';
import { agentTitle, type DescribeStep, formatSpan, nowLine } from './now-line';

export type StatusLine = {
  text: string;
  tone: 'muted' | 'attention';
  /** A clause shown in amber after the text, e.g. one agent that has gone quiet. */
  accent?: string;
};

const SCHEDULED_WAKE_LABEL = 'Scheduled wake';
const MAX_DESCRIPTION = 80;

function clip(text: string): string {
  const trimmed = text.trim();
  return trimmed.length > MAX_DESCRIPTION ? `${trimmed.slice(0, MAX_DESCRIPTION - 1)}…` : trimmed;
}

/** Null when nothing is left to say. */
export function statusLine(
  sections: AgentSections,
  items: readonly WakeHoldItem[],
  now: number,
  describe: DescribeStep,
): StatusLine | null {
  const live = [...sections.needsYou, ...sections.running, ...sections.commands];
  const [first] = live;
  if (sections.needsYou[0]) {
    return { text: `${agentTitle(sections.needsYou[0].entry)} needs you`, tone: 'attention' };
  }
  if (live.length === 1 && first) return oneLine(first, now, describe);
  if (live.length > 1) return manyLine(sections, live, now);
  return waitLine(items);
}

function oneLine(row: AgentRow, now: number, describe: DescribeStep): StatusLine {
  const progress = row.entry.kind === 'workflow' ? workflowProgress(row) : null;
  const line = progress
    ? { text: progress, tone: 'muted' as const }
    : nowLine(row.entry, row.state, now, describe);
  return { text: `${agentTitle(row.entry)} · ${line.text}`, tone: line.tone };
}

/** "2 agents working · 1 command running", naming one agent that has gone quiet. */
function manyLine(sections: AgentSections, live: readonly AgentRow[], now: number): StatusLine {
  const parts: string[] = [];
  if (sections.liveAgents > 0)
    parts.push(`${plural(sections.liveAgents, 'agent', 'agents')} working`);
  if (sections.liveCommands > 0) {
    parts.push(`${plural(sections.liveCommands, 'command', 'commands')} running`);
  }
  const line: StatusLine = { text: parts.join(' · '), tone: 'muted' };
  const quiet = live.find((row) => row.state === 'maybe-stuck');
  if (quiet) {
    const quietFor = formatSpan(now - quiet.entry.lastActivityAt);
    line.accent = `${agentTitle(quiet.entry)} has been quiet for ${quietFor}`;
  }
  return line;
}

/** What a held chat waits on when no agent or command is left running. */
function waitLine(items: readonly WakeHoldItem[]): StatusLine | null {
  if (items.length === 0) return null;
  const checkIns = items.filter((item) => item.label === SCHEDULED_WAKE_LABEL);
  const next = checkIns
    .map((item) => item.nextRunAt)
    .filter((at): at is number => at !== undefined)
    .sort((a, b) => a - b)[0];
  if (checkIns.length === items.length) {
    const at =
      next === undefined
        ? null
        : new Intl.DateTimeFormat(undefined, { timeStyle: 'short' }).format(next);
    return { text: at ? `Checks in again at ${at}` : 'Waiting to check in', tone: 'muted' };
  }
  const [only] = items;
  if (items.length === 1 && only) return { text: clip(only.description), tone: 'muted' };
  return { text: `${plural(items.length, 'task', 'tasks')} still running`, tone: 'muted' };
}
