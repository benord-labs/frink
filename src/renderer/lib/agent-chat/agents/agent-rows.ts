/** Arranges a chat's agents into the Agents tab's sections: each top-level row carries the agents
 * it started (or a workflow's agents) beneath it, in the order they were started. */

import type { AgentActivity } from '../../../../shared/types/wake-hold/agent-activity';
import { type DisplayContext, type DisplayState, displayState, LIVE_STATES } from './display-state';

export type AgentRow = {
  entry: AgentActivity;
  /** The sub-chat whose session owns it; actions on the row go there. */
  subChatId: string;
  state: DisplayState;
  children: AgentRow[];
};

export type AgentSections = {
  needsYou: AgentRow[];
  running: AgentRow[];
  commands: AgentRow[];
  finished: AgentRow[];
  /** Live agents and workflows (not their agents), and live commands. */
  liveAgents: number;
  liveCommands: number;
  maybeStuck: number;
};

export type SubChatAgents = { subChatId: string; agents: readonly AgentActivity[] };

const COMMAND_KINDS: ReadonlySet<string> = new Set(['command', 'watcher', 'background-task']);

const EMPTY_SECTIONS: AgentSections = {
  needsYou: [],
  running: [],
  commands: [],
  finished: [],
  liveAgents: 0,
  liveCommands: 0,
  maybeStuck: 0,
};

export function buildAgentSections(
  lists: readonly SubChatAgents[],
  context: DisplayContext,
): AgentSections {
  const sections: AgentSections = {
    ...EMPTY_SECTIONS,
    needsYou: [],
    running: [],
    commands: [],
    finished: [],
  };
  for (const list of lists) {
    for (const row of nestRows(sections, list, context)) fileRow(sections, row);
  }
  sections.finished.sort((a, b) => (b.entry.endedAt ?? 0) - (a.entry.endedAt ?? 0));
  return sections;
}

/** One sub-chat's rows, each beneath the agent that started it; counts those that may be stuck. */
function nestRows(
  sections: AgentSections,
  { subChatId, agents }: SubChatAgents,
  context: DisplayContext,
): AgentRow[] {
  const rows = new Map<string, AgentRow>();
  for (const entry of agents) {
    const state = displayState(entry, context);
    if (state === 'maybe-stuck') sections.maybeStuck += 1;
    rows.set(entry.id, { entry, subChatId, state, children: [] });
  }
  const roots: AgentRow[] = [];
  for (const row of rows.values()) {
    const parent = row.entry.parentId ? rows.get(row.entry.parentId) : undefined;
    if (parent) parent.children.push(row);
    else roots.push(row);
  }
  return roots;
}

function fileRow(sections: AgentSections, row: AgentRow): void {
  const command = COMMAND_KINDS.has(row.entry.kind);
  if (!LIVE_STATES.has(row.state)) {
    sections.finished.push(row);
    return;
  }
  if (command) sections.liveCommands += 1;
  else sections.liveAgents += 1;
  if (row.state === 'needs-you' || row.children.some((child) => child.state === 'needs-you')) {
    sections.needsYou.push(row);
  } else if (command) sections.commands.push(row);
  else sections.running.push(row);
}

/** Which agent of which sub-chat, as the Agents tab remembers the one it has open. */
export type RowKey = { subChatId: string; id: string };

/** The open agent's row wherever it sits: a section, or beneath the agent or workflow that started
 * it. Null once it has left the list. */
export function findRow(sections: AgentSections, key: RowKey): AgentRow | null {
  const { needsYou, running, commands, finished } = sections;
  return findIn([...needsYou, ...running, ...commands, ...finished], key);
}

function findIn(rows: readonly AgentRow[], key: RowKey): AgentRow | null {
  for (const row of rows) {
    if (row.subChatId === key.subChatId && row.entry.id === key.id) return row;
    const nested = findIn(row.children, key);
    if (nested) return nested;
  }
  return null;
}

/** "2 agents and 1 command", for the tab's header line; null when nothing is live. */
export function liveSummary(sections: AgentSections): string | null {
  const parts: string[] = [];
  if (sections.liveAgents > 0) parts.push(plural(sections.liveAgents, 'agent', 'agents'));
  if (sections.liveCommands > 0) parts.push(plural(sections.liveCommands, 'command', 'commands'));
  return parts.length === 0 ? null : parts.join(' and ');
}

export function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

export type WorkflowPhase = {
  index: number;
  title: string;
  members: AgentRow[];
  done: number;
  live: boolean;
  failed: boolean;
};

/** A workflow's agents grouped by phase, in phase order. */
export function workflowPhases(row: AgentRow): WorkflowPhase[] {
  const phases = new Map<number, WorkflowPhase>();
  for (const member of row.children) {
    if (member.entry.kind !== 'workflow-agent') continue;
    const { index, title } = member.entry.phase ?? { index: 0, title: '' };
    const phase = phases.get(index) ?? {
      index,
      title: title || 'Agents',
      members: [],
      done: 0,
      live: false,
      failed: false,
    };
    phase.members.push(member);
    if (member.state === 'done') phase.done += 1;
    if (LIVE_STATES.has(member.state)) phase.live = true;
    if (member.state === 'failed') phase.failed = true;
    phases.set(index, phase);
  }
  return [...phases.values()].sort((a, b) => a.index - b.index);
}

/** The phase a workflow opens on: the one working, else the first that failed, else the last. */
export function openPhase(phases: readonly WorkflowPhase[]): number | null {
  const pick = phases.find((p) => p.live) ?? phases.find((p) => p.failed) ?? phases.at(-1);
  return pick ? pick.index : null;
}

export function phaseLabel(phase: WorkflowPhase): string {
  if (phase.members.every((member) => member.state === 'up-next'))
    return `${phase.title} · up next`;
  if (!phase.live && phase.done === phase.members.length)
    return `${phase.title} · ${phase.done} done`;
  return `${phase.title} · ${phase.done} of ${phase.members.length} done`;
}

/** A workflow's progress in its current phase: "Critique · 0 of 2 done", or "Plan · up next". */
export function workflowProgress(row: AgentRow): string | null {
  const phases = workflowPhases(row);
  const current = phases.find((phase) => phase.live) ?? phases.at(-1);
  return current ? phaseLabel(current) : null;
}

/** A workflow as a whole: "3 agents · 1 working · 1 done"; null before any agent is known. */
export function workflowSummary(row: AgentRow): string | null {
  const members = row.children.filter((child) => child.entry.kind === 'workflow-agent');
  if (members.length === 0) return null;
  const count = (states: readonly string[]) =>
    members.filter((m) => states.includes(m.state)).length;
  const tallies: [number, string][] = [
    [count(['working', 'starting', 'maybe-stuck', 'needs-you']), 'working'],
    [count(['done']), 'done'],
    [count(['failed']), 'failed'],
    [count(['stopped', 'ended']), 'stopped'],
  ];
  const parts = tallies.filter(([n]) => n > 0).map(([n, label]) => `${n} ${label}`);
  const total = `${members.length} ${members.length === 1 ? 'agent' : 'agents'}`;
  return [total, ...parts].join(' · ');
}
