/** A workflow on its own page: its numbered phases, the live and failed ones open; a phase with
 * many agents shows a hive, with rows only for the agents that need a look. */

import { useAtom } from 'jotai';
import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';
import {
  hiveRows,
  phaseMeta,
  type RailPhase,
  type AgentRow as Row,
  shimmerIds,
  workflowRail,
} from '../../../lib/agent-chat/agents/agent-rows';
import { agentsViewStateAtomFamily } from '../../../lib/agent-chat/agents/agents-atoms';
import { LIVE_STATES } from '../../../lib/agent-chat/agents/display-state';
import { cn } from '../../../lib/utils';
import { AgentRow } from '../AgentRow';
import { Hive } from './Hive';

/** Past this many agents a phase shows a hive instead of a row each. */
const HIVE_AFTER = 8;

type WorkflowPageProps = { row: Row; chatId: string; now: number; onOpen: (row: Row) => void };

export function WorkflowPage({ row, chatId, now, onOpen }: WorkflowPageProps) {
  const rail = workflowRail(row);
  if (rail.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">Its agents show up here once they start.</p>
    );
  }
  const shimmering = shimmerIds(rail.flatMap((phase) => phase.members));
  return (
    <ol aria-label="Phases" className="-mx-1.5">
      {rail.map((phase, position) => (
        <Phase
          key={phase.index}
          phase={phase}
          number={position + 1}
          // A lone phase has nothing to fold away from.
          lone={rail.length === 1}
          stateKey={`${row.subChatId}:${row.entry.id}:${phase.index}`}
          chatId={chatId}
          now={now}
        >
          <Members
            phase={phase}
            stateKey={`${row.subChatId}:${row.entry.id}:${phase.index}:all`}
            chatId={chatId}
            now={now}
            shimmering={shimmering}
            onOpen={onOpen}
          />
        </Phase>
      ))}
    </ol>
  );
}

/** How far a workflow got, drawn over the bottom edge of its page's header. */
export function WorkflowProgress({ row }: { row: Row }) {
  const members = workflowRail(row).flatMap((phase) => phase.members);
  if (members.length === 0) return null;
  const settled = members.filter((member) => !LIVE_STATES.has(member.state)).length;
  return (
    <div aria-hidden className="absolute inset-x-0 -bottom-px h-px">
      <div
        className="h-full bg-foreground/50 transition-[width] duration-300"
        style={{ width: `${(settled / members.length) * 100}%` }}
      />
    </div>
  );
}

/** Whether the user opened or closed a phase or a hive's rest, remembered per chat; undefined
 * until they do, so it keeps its default. */
function useOpenState(chatId: string, key: string) {
  const [opened, setOpened] = useAtom(agentsViewStateAtomFamily(chatId));
  const setOpen = (open: boolean) => setOpened((all) => ({ ...all, [key]: open }));
  return { picked: opened[key], setOpen };
}

type MembersProps = {
  phase: RailPhase;
  stateKey: string;
  chatId: string;
  now: number;
  shimmering: ReadonlySet<string>;
  onOpen: (row: Row) => void;
};

/** A phase's agents: a row each, or past eight a hive with rows only for those that need a look. */
function Members({ phase, stateKey, chatId, now, shimmering, onOpen }: MembersProps) {
  const { picked: expanded = false, setOpen } = useOpenState(chatId, stateKey);
  const big = phase.members.length > HIVE_AFTER;
  const { rows, rest } = !big || expanded ? { rows: phase.members, rest: null } : hiveRows(phase);
  return (
    <>
      {big ? <Hive members={phase.members} now={now} onOpen={onOpen} /> : null}
      <ul>
        {rows.map((member) => (
          <AgentRow
            key={member.entry.id}
            row={member}
            now={now}
            shimmer={shimmering.has(member.entry.id)}
            onOpen={onOpen}
          />
        ))}
      </ul>
      {big ? (
        <button
          type="button"
          onClick={() => setOpen(!expanded)}
          className="mx-2 mt-0.5 rounded-sm text-xs text-muted-foreground hover:text-foreground focus-visible:text-foreground focus-visible:underline focus-visible:outline-none"
        >
          {rest ?? 'Show fewer'}
        </button>
      ) : null}
    </>
  );
}

type PhaseProps = {
  phase: RailPhase;
  number: number;
  lone: boolean;
  stateKey: string;
  chatId: string;
  now: number;
  children: ReactNode;
};

/** Done, current and next read by weight and tone alone: the live phase in medium, the next muted. */
const PHASE_TITLE: Record<RailPhase['state'], string> = {
  live: 'font-medium text-foreground',
  failed: 'text-foreground',
  done: 'text-foreground',
  'up-next': 'text-muted-foreground',
};

/** One numbered phase; live and failed phases start open. */
function Phase({ phase, number, lone, stateKey, chatId, now, children }: PhaseProps) {
  const { picked, setOpen } = useOpenState(chatId, stateKey);
  const open = picked ?? (lone || phase.state === 'live' || phase.state === 'failed');
  return (
    <li className="pb-1">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex w-full items-baseline gap-2.5 rounded-md px-2 py-1 text-left transition-colors hover:bg-foreground/5 focus-visible:bg-foreground/10 focus-visible:outline-none"
      >
        <span className="w-3 shrink-0 text-xs tabular-nums text-muted-foreground">{number}</span>
        <span className={cn('min-w-0 truncate text-sm', PHASE_TITLE[phase.state])}>
          {phase.title}
        </span>
        <span className="ml-auto shrink-0 text-xs tabular-nums text-muted-foreground">
          {phaseMeta(phase, now)}
          {phase.failed > 0 ? (
            <>
              {' · '}
              <span className="text-destructive">{phase.failed} failed</span>
            </>
          ) : null}
        </span>
        <ChevronRight
          className={cn(
            'size-3.5 shrink-0 self-center text-muted-foreground transition-transform duration-150',
            open && 'rotate-90',
          )}
          aria-hidden
        />
      </button>
      {/* Members' ages line up under the phase's meta, clear of its chevron. */}
      {open ? <div className="pr-6 pl-5.5">{children}</div> : null}
    </li>
  );
}
