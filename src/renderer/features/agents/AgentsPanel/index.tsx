/** One agent tab of a chat's side panel (its agents or workflows), grouped by what they need, each
 * row saying in plain words what it is doing now. A row opens that item. */

import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import { memo } from 'react';
import {
  type AgentTab,
  ancestors,
  findRow,
  groupRows,
  type AgentRow as Row,
  rowKey,
  shimmerIds,
} from '../../../lib/agent-chat/agents/agent-rows';
import {
  agentClockAtom,
  agentsViewStateAtomFamily,
  chatAgentSectionsAtomFamily,
} from '../../../lib/agent-chat/agents/agents-atoms';
import { FAILURE_RED } from '../../../lib/agent-chat/agents/display-state';
import { chatPanelsAtomFamily, openAgentAtom } from '../../../lib/atoms/side-panel-dock';
import { cn } from '../../../lib/utils';
import { AgentRow } from '../AgentRow';
import { AgentView } from '../AgentView';

/** Done rows past this many fold behind "Show N more". */
const DONE_SHOWN = 8;

type GroupProps = {
  title: string;
  rows: readonly Row[];
  /** How many of the rows show; the heading still counts them all. */
  shown?: number;
  now: number;
  shimmering?: ReadonlySet<string>;
  onOpen: (row: Row) => void;
};

function Group({ title, rows, shown = rows.length, now, shimmering, onOpen }: GroupProps) {
  if (rows.length === 0) return null;
  return (
    <section aria-label={title} className="pb-3">
      <h3 className="px-2 pb-1 text-xs text-muted-foreground">
        {title} <span className="tabular-nums">{rows.length}</span>
      </h3>
      <ul>
        {rows.slice(0, shown).map((row) => (
          <AgentRow
            key={`${row.subChatId}:${row.entry.id}`}
            row={row}
            now={now}
            shimmer={shimmering?.has(row.entry.id)}
            onOpen={onOpen}
          />
        ))}
      </ul>
    </section>
  );
}

export const AgentsPanel = memo(function AgentsPanel({
  chatId,
  tab,
}: {
  chatId: string;
  tab: AgentTab;
}) {
  const groups = useAtomValue(chatAgentSectionsAtomFamily(chatId))[tab];
  const now = useAtomValue(agentClockAtom);
  const opened = useAtomValue(chatPanelsAtomFamily(chatId)).opened?.[tab];
  const openAgent = useSetAtom(openAgentAtom);
  const [view, setView] = useAtom(agentsViewStateAtomFamily(chatId));
  const onOpen = (row: Row | null) => openAgent({ chatId, tab, agent: row ? rowKey(row) : null });
  const roots = groupRows(groups);
  const openRow = opened ? findRow(roots, opened) : null;
  if (openRow) {
    const trail = ancestors(roots, openRow);
    // Keyed, so opening another item from inside one starts fresh and takes focus again.
    return (
      <AgentView
        key={`${openRow.subChatId}:${openRow.entry.id}`}
        tab={tab}
        row={openRow}
        trail={trail}
        chatId={chatId}
        now={now}
        onBack={() => onOpen(trail.at(-1) ?? null)}
        onOpen={onOpen}
      />
    );
  }
  const { needsYou, working, done } = groups;
  const shimmering = shimmerIds([...needsYou, ...working]);
  const foldKey = `${tab}:all-done`;
  const allDone = view[foldKey] ?? false;
  const more = done.length - DONE_SHOWN;
  return (
    <div className={cn('flex min-h-0 flex-1 flex-col overflow-y-auto px-1.5 py-2', FAILURE_RED)}>
      <Group title="Needs you" rows={needsYou} now={now} shimmering={shimmering} onOpen={onOpen} />
      <Group title="Working" rows={working} now={now} shimmering={shimmering} onOpen={onOpen} />
      <Group
        title="Done"
        rows={done}
        shown={allDone ? done.length : DONE_SHOWN}
        now={now}
        onOpen={onOpen}
      />
      {more > 0 ? (
        <button
          type="button"
          onClick={() => setView({ ...view, [foldKey]: !allDone })}
          className="mx-2 self-start rounded-sm text-xs text-muted-foreground hover:text-foreground focus-visible:text-foreground focus-visible:underline focus-visible:outline-none"
        >
          {allDone ? 'Show fewer' : `Show ${more} more`}
        </button>
      ) : null}
    </div>
  );
});
