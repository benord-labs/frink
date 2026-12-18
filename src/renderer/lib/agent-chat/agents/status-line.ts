/** The one line above the composer while a chat's agents, workflows or commands run: its label says
 * what is going on, and one button per tab with live items opens that tab or the one item. */

import type { WakeHoldItem } from '../../../../shared/types/wake-hold';
import {
  AGENT_TABS,
  type AgentRow,
  type AgentSections,
  type AgentTab,
  askingIn,
  plural,
  type RowKey,
  rowKey,
  workflowProgress,
} from './agent-rows';
import {
  agentTitle,
  COMMAND_KINDS,
  type DescribeStep,
  elapsedLabel,
  formatSpan,
  nowLine,
} from './now-line';

export type StatusNoun = 'agent' | 'workflow' | 'command';

/** "View agent" opens that one item; "2 agents" opens its tab's list (`target` null). */
export type StatusAction = {
  tab: AgentTab;
  noun: StatusNoun;
  label: string;
  target: RowKey | null;
};

export type StatusLine = {
  text: string;
  /** Said after the text while the row is wide enough. */
  detail?: string;
  tone: 'muted' | 'attention';
  /** A clause shown in amber after the text, e.g. one agent that has gone quiet. */
  accent?: string;
  actions: readonly StatusAction[];
};

const SCHEDULED_WAKE_LABEL = 'Scheduled wake';
const MAX_DESCRIPTION = 80;
const TAB_NOUN: Record<AgentTab, StatusNoun> = {
  agents: 'agent',
  workflows: 'workflow',
  commands: 'command',
};

/** A row with the tab it lives in. */
type Placed = { tab: AgentTab; row: AgentRow };

function clip(text: string): string {
  const trimmed = text.trim();
  return trimmed.length > MAX_DESCRIPTION ? `${trimmed.slice(0, MAX_DESCRIPTION - 1)}…` : trimmed;
}

function viewRow({ tab, row }: Placed): StatusAction {
  const { kind } = row.entry;
  const noun = kind === 'workflow' ? 'workflow' : COMMAND_KINDS.has(kind) ? 'command' : 'agent';
  return { tab, noun, label: `View ${noun}`, target: rowKey(row) };
}

/** One count per tab with live items: "2 agents", "1 workflow", "1 command". */
function tabActions(live: readonly Placed[]): StatusAction[] {
  return AGENT_TABS.flatMap((tab) => {
    const n = live.filter((placed) => placed.tab === tab).length;
    const noun = TAB_NOUN[tab];
    return n === 0 ? [] : [{ tab, noun, label: plural(n, noun, `${noun}s`), target: null }];
  });
}

export function statusLine(
  sections: AgentSections,
  items: readonly WakeHoldItem[],
  now: number,
  describe: DescribeStep,
): StatusLine {
  const live = AGENT_TABS.flatMap((tab) => {
    const { needsYou, working } = sections[tab];
    return [...needsYou, ...working].map((row) => ({ tab, row }));
  });
  const asking = live.flatMap(({ tab, row }) => askingIn(row).map((one) => ({ tab, row: one })));
  const [first] = asking;
  if (asking.length > 1) {
    const text = `${asking.length} agents need your OK`;
    return { text, tone: 'attention', actions: tabActions(live) };
  }
  if (first) {
    const { entry } = first.row;
    const detail = entry.tool ? describe(entry.tool) : undefined;
    const text = `${agentTitle(entry)} needs your OK`;
    return { text, detail, tone: 'attention', actions: [viewRow(first)] };
  }
  const [only] = live;
  if (live.length === 1 && only) return oneLine(only, now, describe);
  if (live.length > 1) return manyLine(live, now);
  return waitLine(items);
}

/** "Map the auth module — Reading login.ts · 4m". */
function oneLine(placed: Placed, now: number, describe: DescribeStep): StatusLine {
  const { entry, state, command } = placed.row;
  const said = entry.kind === 'workflow' ? null : nowLine(entry, state, now, describe, command);
  const line = entry.kind === 'workflow' ? workflowProgress(placed.row)?.text : said?.text;
  const detail = [line, elapsedLabel(entry, state, now)].filter(Boolean).join(' · ');
  const tone = said?.tone ?? 'muted';
  const text = agentTitle(entry);
  return { text, detail: detail || undefined, tone, actions: [viewRow(placed)] };
}

/** "Running", naming one agent that has gone quiet; the buttons count what runs. */
function manyLine(live: readonly Placed[], now: number): StatusLine {
  const line: StatusLine = { text: 'Running', tone: 'muted', actions: tabActions(live) };
  const quiet = live.find(({ row }) => row.state === 'maybe-stuck');
  if (quiet) {
    const quietFor = formatSpan(now - quiet.row.entry.lastActivityAt);
    line.accent = `${agentTitle(quiet.row.entry)} quiet for ${quietFor}`;
  }
  return line;
}

function isCheckIn(item: WakeHoldItem): boolean {
  return item.label === SCHEDULED_WAKE_LABEL;
}

/** "Checks in again at 12:20 · repeats". */
function checkInText(item: WakeHoldItem | undefined): string {
  if (item?.nextRunAt === undefined) return 'Waiting to check in';
  const time = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' }).format(item.nextRunAt);
  return `Checks in again at ${time}${item.recurring ? ' · repeats' : ''}`;
}

/** What a held chat waits on when nothing in its tabs is live: no tab holds it, so no button. */
function waitLine(items: readonly WakeHoldItem[]): StatusLine {
  const said = (text: string): StatusLine => ({ text, tone: 'muted', actions: [] });
  const checkIns = items.filter(isCheckIn);
  if (checkIns.length > 0 && checkIns.length === items.length) {
    const [next] = checkIns.sort((a, b) => (a.nextRunAt ?? Infinity) - (b.nextRunAt ?? Infinity));
    return said(checkInText(next));
  }
  const [only] = items;
  if (items.length === 1 && only) return said(clip(only.description));
  if (items.length === 0) return said('Finishing up');
  return said(`${plural(items.length, 'task', 'tasks')} still running`);
}
