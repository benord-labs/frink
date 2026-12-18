/** A workflow on its own page: its phases down a rail, the live and failed ones open. A phase with
 * many agents shows a hive of squares, with rows only for the agents that need a look. */

import { useAtom } from 'jotai';
import { ChevronRight, CircleCheck, CircleDashed, CircleX } from 'lucide-react';
import type { ReactNode } from 'react';
import {
  hiveRows,
  phaseMeta,
  type RailPhase,
  type AgentRow as Row,
  SPIN_BUDGET,
  spinningIds,
  workflowRail,
} from '../../../lib/agent-chat/agents/agent-rows';
import { agentsViewStateAtomFamily } from '../../../lib/agent-chat/agents/agents-atoms';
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
  // The header's own tile spins too, so the agents here get one fewer.
  const spinning = spinningIds(
    rail.flatMap((phase) => phase.members),
    SPIN_BUDGET - 1,
  );
  return (
    <ol aria-label="Phases">
      {rail.map((phase, position) => (
        <Phase
          key={phase.index}
          phase={phase}
          number={position + 1}
          last={position === rail.length - 1}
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
            spinning={spinning}
            onOpen={onOpen}
          />
        </Phase>
      ))}
    </ol>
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
  spinning: ReadonlySet<string>;
  onOpen: (row: Row) => void;
};

/** A phase's agents: a row each, or past eight a hive with rows only for those that need a look. */
function Members({ phase, stateKey, chatId, now, spinning, onOpen }: MembersProps) {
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
            spin={spinning.has(member.entry.id)}
            onOpen={onOpen}
          />
        ))}
      </ul>
      {big ? (
        <button
          type="button"
          onClick={() => setOpen(!expanded)}
          className="mx-2 mt-0.5 rounded-sm text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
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
  last: boolean;
  lone: boolean;
  stateKey: string;
  chatId: string;
  now: number;
  children: ReactNode;
};

/** One phase on the rail; live and failed phases start open. */
function Phase({ phase, number, last, lone, stateKey, chatId, now, children }: PhaseProps) {
  const { picked, setOpen } = useOpenState(chatId, stateKey);
  const open = picked ?? (lone || phase.state === 'live' || phase.state === 'failed');
  return (
    <li className="flex gap-2.5">
      <span className="flex w-[18px] shrink-0 flex-col items-center pt-[3px]">
        <PhaseMark state={phase.state} />
        {last ? null : <span className="mt-1 w-px flex-1 bg-border/70" />}
      </span>
      <div className="min-w-0 flex-1 pb-3">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="flex w-full items-center gap-2 rounded-md py-0.5 pr-1 text-left transition-colors hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          <span className="w-3 text-xs tabular-nums text-muted-foreground">{number}</span>
          <span className="min-w-0 truncate text-sm text-foreground">{phase.title}</span>
          <span className="ml-auto shrink-0 text-xs tabular-nums text-muted-foreground">
            {phaseMeta(phase, now)}
          </span>
          <ChevronRight
            className={cn(
              'size-3.5 shrink-0 text-muted-foreground transition-transform duration-150',
              open && 'rotate-90',
            )}
            aria-hidden
          />
        </button>
        {open ? <div className="pt-1">{children}</div> : null}
      </div>
    </li>
  );
}

function PhaseMark({ state }: { state: RailPhase['state'] }) {
  if (state === 'live') {
    return (
      <span className="flex size-[18px] items-center justify-center rounded-full bg-primary/12">
        <span className="size-1.5 rounded-full bg-primary" />
      </span>
    );
  }
  const Icon = state === 'done' ? CircleCheck : state === 'failed' ? CircleX : CircleDashed;
  return (
    <Icon
      className={cn(
        'size-[18px]',
        state === 'failed' ? 'text-destructive' : 'text-muted-foreground',
        state === 'up-next' && 'opacity-60',
      )}
      strokeWidth={1.5}
      aria-hidden
    />
  );
}
