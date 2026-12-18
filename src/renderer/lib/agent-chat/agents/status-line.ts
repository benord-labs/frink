/** The one line above the composer while a chat's agents, workflows or commands run: its label says
 * what is going on, and one button per kind with live items opens its tab or the one item, or for a
 * command, shows its card in the chat. */

import type { WakeHoldItem } from '../../../../shared/types/wake-hold';
import {
  AGENT_HOMES,
  type AgentHome,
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

/** "View agent" opens one item, "2 agents" its tab's list (`target` null); a command's button shows
 * the chat card of the tool call that started it, in the sub-chat holding it. */
export type StatusAction = { noun: StatusNoun; label: string; count?: number } & (
  | { tab: AgentTab; target: RowKey | null }
  | { card: string; subChatId: string }
);

export type StatusLine = {
  text: string;
  /** Said after the text while the row is wide enough. */
  detail?: string;
  tone: 'muted' | 'attention';
  actions: readonly StatusAction[];
};

const SCHEDULED_WAKE_LABEL = 'Scheduled wake';
const MAX_DESCRIPTION = 80;
const HOME_NOUN: Record<AgentHome, StatusNoun> = {
  agents: 'agent',
  workflows: 'workflow',
  chat: 'command',
};

/** A row with where it lives. */
type Placed = { home: AgentHome; row: AgentRow };

function clip(text: string): string {
  const trimmed = text.trim();
  return trimmed.length > MAX_DESCRIPTION ? `${trimmed.slice(0, MAX_DESCRIPTION - 1)}…` : trimmed;
}

/** Opens the one item; a command without a card to show gets no button. */
function viewRow({ home, row }: Placed): StatusAction[] {
  const { kind, toolCallId } = row.entry;
  const noun = kind === 'workflow' ? 'workflow' : COMMAND_KINDS.has(kind) ? 'command' : 'agent';
  const label = `View ${noun}`;
  if (home !== 'chat') return [{ tab: home, noun, label, target: rowKey(row) }];
  return toolCallId ? [{ noun, label, card: toolCallId, subChatId: row.subChatId }] : [];
}

/** One count per kind with live items: "2 agents", "1 workflow", "1 command". Several commands'
 * button shows the first one's card, the others sit beside it in the chat. */
function homeActions(live: readonly Placed[]): StatusAction[] {
  return AGENT_HOMES.flatMap((home): StatusAction[] => {
    const rows = live.filter((placed) => placed.home === home).map(({ row }) => row);
    const count = rows.length;
    const noun = HOME_NOUN[home];
    const label = count === 1 ? noun : `${noun}s`;
    if (count === 0) return [];
    if (home !== 'chat') return [{ tab: home, noun, label, count, target: null }];
    const first = rows.find((row) => row.entry.toolCallId);
    const card = first?.entry.toolCallId;
    return first && card ? [{ noun, label, count, card, subChatId: first.subChatId }] : [];
  });
}

export function statusLine(
  sections: AgentSections,
  items: readonly WakeHoldItem[],
  now: number,
  describe: DescribeStep,
): StatusLine {
  const live = AGENT_HOMES.flatMap((home) => {
    const { needsYou, working } = sections[home];
    return [...needsYou, ...working].map((row) => ({ home, row }));
  });
  const asking = live.flatMap(({ home, row }) => askingIn(row).map((one) => ({ home, row: one })));
  const [first] = asking;
  if (asking.length > 1) {
    const text = `${asking.length} agents need your OK`;
    return { text, tone: 'attention', actions: homeActions(live) };
  }
  if (first) {
    const { entry } = first.row;
    const detail = entry.tool ? describe(entry.tool) : undefined;
    // The state leads, so a narrow row cuts only the name.
    const text = `Needs your OK: ${agentTitle(entry)}`;
    return { text, detail, tone: 'attention', actions: viewRow(first) };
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
  return { text, detail: detail || undefined, tone, actions: viewRow(placed) };
}

/** The one agent that has gone quiet, else "Running"; the buttons count what runs. */
function manyLine(live: readonly Placed[], now: number): StatusLine {
  const quiet = live.find(({ row }) => row.state === 'maybe-stuck')?.row.entry;
  const text = quiet
    ? `Quiet for ${formatSpan(now - quiet.lastActivityAt)}: “${agentTitle(quiet)}”`
    : 'Running';
  return { text, tone: 'muted', actions: homeActions(live) };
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

/** What a held chat waits on when no agent, workflow or command is live: nothing to open. */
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
