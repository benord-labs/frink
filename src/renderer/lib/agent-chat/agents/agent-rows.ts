/** Arranges a chat's agents into the side panel's agent tabs, one per concern: each top-level row
 * carries what it started beneath it, and each tab groups its rows by what they need. A command the
 * main agent left running has no tab: its own card in the chat shows it. */

import type {
  AgentActivity,
  AgentActivityKind,
} from '../../../../shared/types/wake-hold/agent-activity';
import type { WakeHoldState } from '../../../../shared/types/wake-hold';
import {
  DISPLAY_RANK,
  type DisplayContext,
  type DisplayState,
  displayState,
  LIVE_STATES,
} from './display-state';
import { agentTitle, formatSpan } from './now-line';

export type AgentRow = {
  entry: AgentActivity;
  /** The sub-chat whose session owns it; actions on the row go there. */
  subChatId: string;
  state: DisplayState;
  children: AgentRow[];
  /** A command's shell line, when the held snapshot names it: the record has none of its own. */
  command?: string;
};

export type AgentTab = 'agents' | 'workflows';
export const AGENT_TABS: readonly AgentTab[] = ['agents', 'workflows'];
export const AGENT_TAB_LABEL: Record<AgentTab, string> = {
  agents: 'Agents',
  workflows: 'Workflows',
};
/** Where a top-level item lives: an agent tab, or its own card in the chat. */
export type AgentHome = AgentTab | 'chat';
export const AGENT_HOMES: readonly AgentHome[] = [...AGENT_TABS, 'chat'];

export function isAgentTab(tab: string | undefined): tab is AgentTab {
  return AGENT_TABS.some((agentTab) => agentTab === tab);
}

/** Where a top-level item lives, with everything it started. */
const HOME_OF_KIND: Record<AgentActivityKind, AgentHome> = {
  agent: 'agents',
  workflow: 'workflows',
  'workflow-agent': 'workflows',
  command: 'chat',
  watcher: 'chat',
  'background-task': 'chat',
};

/** One tab's rows: those waiting on the user, those still working, and the finished, newest first. */
export type AgentGroups = { needsYou: AgentRow[]; working: AgentRow[]; done: AgentRow[] };
export type AgentSections = Record<AgentHome, AgentGroups>;

export type SubChatAgents = {
  subChatId: string;
  agents: readonly AgentActivity[];
  /** Shell lines by task id, from the sub-chat's held snapshot. */
  commands?: ReadonlyMap<string, string>;
};

/** The shell lines a held snapshot names, by task id. */
export function commandLines(hold: WakeHoldState | null): ReadonlyMap<string, string> {
  return new Map(
    hold?.waitingOn.flatMap((item) => (item.command ? [[item.id, item.command]] : [])),
  );
}

const emptyGroups = (): AgentGroups => ({ needsYou: [], working: [], done: [] });

export function buildAgentSections(
  lists: readonly SubChatAgents[],
  context: DisplayContext,
): AgentSections {
  const sections = { agents: emptyGroups(), workflows: emptyGroups(), chat: emptyGroups() };
  for (const list of lists) {
    for (const row of nestRows(list, context)) fileRow(sections[HOME_OF_KIND[row.entry.kind]], row);
  }
  for (const home of AGENT_HOMES) {
    sections[home].done.sort((a, b) => (b.entry.endedAt ?? 0) - (a.entry.endedAt ?? 0));
  }
  return sections;
}

/** One sub-chat's rows, each beneath the agent that started it. */
function nestRows(
  { subChatId, agents, commands }: SubChatAgents,
  context: DisplayContext,
): AgentRow[] {
  const rows = new Map<string, AgentRow>();
  for (const entry of agents) {
    const state = displayState(entry, context);
    rows.set(entry.id, { entry, subChatId, state, children: [], command: commands?.get(entry.id) });
  }
  const roots: AgentRow[] = [];
  for (const row of rows.values()) {
    const parent = row.entry.parentId ? rows.get(row.entry.parentId) : undefined;
    if (parent) parent.children.push(row);
    else roots.push(row);
  }
  return roots;
}

function fileRow(groups: AgentGroups, row: AgentRow): void {
  if (askingIn(row).length > 0) groups.needsYou.push(row);
  else if (isLive(row)) groups.working.push(row);
  else groups.done.push(row);
}

/** Live while it, or anything it started, still runs: a finished agent's command keeps it live. */
function isLive(row: AgentRow): boolean {
  return LIVE_STATES.has(row.state) || row.children.some(isLive);
}

/** The rows waiting on the user: the row itself, or the agents under it that ask. */
export function askingIn(row: AgentRow): AgentRow[] {
  return row.state === 'needs-you' ? [row] : row.children.flatMap(askingIn);
}

export function groupRows({ needsYou, working, done }: AgentGroups): AgentRow[] {
  return [...needsYou, ...working, ...done];
}

/** The tab an item opens in: that of the item at the top of what started it; null for a command
 * the main agent left running, which only its chat card shows. */
export function agentTabOf(entries: readonly AgentActivity[], id: string): AgentTab | null {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  let entry = byId.get(id);
  for (let hops = 0; hops < entries.length; hops += 1) {
    const parent = entry?.parentId ? byId.get(entry.parentId) : undefined;
    if (!parent) break;
    entry = parent;
  }
  const home = entry ? HOME_OF_KIND[entry.kind] : 'chat';
  return home === 'chat' ? null : home;
}

/** A tab's badge and tooltip: what runs in it and whether something there waits on the user. */
type AgentTabSummary = { live: number; needsYou: boolean; hint: string | null };
/** Only the tabs the chat has items for. */
export type ChatAgentTabs = Partial<Record<AgentTab, AgentTabSummary>>;

export function agentTabs(sections: AgentSections): ChatAgentTabs {
  const tabs: ChatAgentTabs = {};
  for (const tab of AGENT_TABS) {
    const groups = sections[tab];
    if (groupRows(groups).length === 0) continue;
    const asking = groups.needsYou.flatMap(askingIn);
    const live = groups.needsYou.length + groups.working.length;
    tabs[tab] = { live, needsYou: asking.length > 0, hint: tabHint(asking, live) };
  }
  return tabs;
}

function tabHint(asking: readonly AgentRow[], live: number): string | null {
  if (asking.length > 0) return needsOkText(asking);
  return live > 0 ? `${live} running` : null;
}

/** "Needs your OK: security", state first like every other row, or "2 need your OK". */
export function needsOkText(asking: readonly AgentRow[]): string {
  const [only] = asking;
  return only && asking.length === 1
    ? `Needs your OK: ${agentTitle(only.entry)}`
    : `${asking.length} need your OK`;
}

/** Which agent of which sub-chat, as the Agents tab remembers the one it has open. A workflow
 * agent also keeps its place in its workflow, which outlives its id when it starts or retries. */
export type RowKey = { subChatId: string; id: string; parentId?: string; memberIndex?: number };

export function rowKey({ subChatId, entry }: AgentRow): RowKey {
  const { memberIndex } = entry;
  if (memberIndex === undefined) return { subChatId, id: entry.id };
  return { subChatId, id: entry.id, parentId: entry.parentId, memberIndex };
}

/** The open item's row wherever it sits: a group, or beneath the agent or workflow that started
 * it; else the agent that took its place in its workflow. Null once it has left the list. */
export function findRow(rows: readonly AgentRow[], key: RowKey): AgentRow | null {
  const mine = (row: AgentRow) => row.subChatId === key.subChatId;
  return (
    findIn(rows, (row) => mine(row) && row.entry.id === key.id) ??
    (key.memberIndex === undefined
      ? null
      : findIn(
          rows,
          (row) =>
            mine(row) &&
            row.entry.parentId === key.parentId &&
            row.entry.memberIndex === key.memberIndex,
        ))
  );
}

function findIn(rows: readonly AgentRow[], match: (row: AgentRow) => boolean): AgentRow | null {
  for (const row of rows) {
    if (match(row)) return row;
    const nested = findIn(row.children, match);
    if (nested) return nested;
  }
  return null;
}

/** The rows above an open one, outermost first: a workflow above its agent. */
export function ancestors(rows: readonly AgentRow[], row: AgentRow): AgentRow[] {
  const id = row.entry.parentId;
  const parent = id ? findRow(rows, { subChatId: row.subChatId, id }) : null;
  return parent ? [...ancestors(rows, parent), parent] : [];
}

export function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** One phase of a workflow: its agents, most urgent first (needs you, failed, live, up next, done). */
export type RailPhase = {
  index: number;
  title: string;
  members: AgentRow[];
  done: number;
  failed: number;
  state: 'live' | 'failed' | 'done' | 'up-next';
};

/** A workflow's agents grouped by phase, in phase order. */
export function workflowRail(row: AgentRow): RailPhase[] {
  const phases = new Map<number, RailPhase>();
  for (const member of row.children) {
    if (member.entry.kind !== 'workflow-agent') continue;
    const { index, title } = member.entry.phase ?? { index: 0, title: '' };
    const phase = phases.get(index) ?? {
      index,
      title: title || 'Agents',
      members: [],
      done: 0,
      failed: 0,
      state: 'done',
    };
    phase.members.push(member);
    if (member.state === 'done') phase.done += 1;
    if (member.state === 'failed') phase.failed += 1;
    phases.set(index, phase);
  }
  return [...phases.values()].sort((a, b) => a.index - b.index).map(settlePhase);
}

function settlePhase(phase: RailPhase): RailPhase {
  phase.members.sort((a, b) => DISPLAY_RANK[a.state] - DISPLAY_RANK[b.state]);
  const pending = phase.members.filter((member) => LIVE_STATES.has(member.state));
  if (pending.length === phase.members.length && pending.every((m) => m.state === 'up-next')) {
    phase.state = 'up-next';
  } else if (pending.length > 0) phase.state = 'live';
  else if (phase.failed > 0) phase.state = 'failed';
  return phase;
}

/** A workflow in words: its current phase ("Critique · 2 of 5 done"), or once it settled, its size
 * ("4 phases · 10 agents"). `failed` counts the agents that failed there. */
export function workflowProgress(row: AgentRow): { text: string; failed: number } | null {
  const rail = workflowRail(row);
  const current = LIVE_STATES.has(row.state)
    ? rail.find((phase) => phase.state === 'live' || phase.state === 'up-next')
    : undefined;
  if (current) {
    const text = `${current.title} · ${current.done} of ${current.members.length} done`;
    return { text, failed: current.failed };
  }
  if (rail.length === 0) return null;
  const agents = rail.reduce((n, phase) => n + phase.members.length, 0);
  const failed = rail.reduce((n, phase) => n + phase.failed, 0);
  const text = `${plural(rail.length, 'phase', 'phases')} · ${plural(agents, 'agent', 'agents')}`;
  return { text, failed };
}

/** A phase row's right side: "3 of 3 done · 2m", "2 of 5 done · 6m" or "Up next". */
export function phaseMeta(phase: RailPhase, now: number): string {
  if (phase.state === 'up-next') return 'Up next';
  const count = `${phase.done} of ${phase.members.length} done`;
  const ran = phase.members.filter((member) => member.state !== 'up-next');
  const start = Math.min(...ran.map((member) => member.entry.startedAt));
  const end =
    phase.state === 'live' ? now : Math.max(...ran.map((member) => member.entry.endedAt ?? now));
  return end - start < 60_000 ? count : `${count} · ${formatSpan(end - start)}`;
}

/** Under a hive, rows only for agents that ask, failed or still run; this many at most. */
const HIVE_ROWS = 6;
const needsLook = ({ state }: AgentRow) =>
  state === 'failed' || (LIVE_STATES.has(state) && state !== 'up-next');
/** Every state's word in the overflow line, so a state added later can't drop out of the count. */
const REST_LABEL: Record<DisplayState, string> = {
  'needs-you': 'more need you',
  failed: 'more failed',
  'maybe-stuck': 'more working',
  working: 'more working',
  starting: 'more working',
  paused: 'more working',
  done: 'done',
  stopped: 'done',
  ended: 'done',
  'up-next': 'up next',
};
const REST_ORDER = ['more need you', 'done', 'more working', 'more failed', 'up next'];

/** A big phase's rows under its hive, and the rest in one line: "+ 9 done · 2 more working". */
export function hiveRows(phase: RailPhase) {
  const rows = phase.members.filter(needsLook).slice(0, HIVE_ROWS);
  const hidden = phase.members.filter((member) => !rows.includes(member));
  const parts = REST_ORDER.flatMap((label) => {
    const n = hidden.filter((member) => REST_LABEL[member.state] === label).length;
    return n === 0 ? [] : [`${n} ${label}`];
  });
  return { rows, rest: parts.length === 0 ? null : `+ ${parts.join(' · ')}` };
}

/** At most this many live lines shimmer at once on screen; past it they hold still. */
const SHIMMER_BUDGET = 4;

export function shimmerIds(rows: readonly AgentRow[]): ReadonlySet<string> {
  const working = rows.filter((row) => row.state === 'working').slice(0, SHIMMER_BUDGET);
  return new Set(working.map((row) => row.entry.id));
}
