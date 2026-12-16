/** One agent, workflow or command in the Agents tab: a calm two-line row, with the agents it
 * started beneath it. */

import {
  Circle,
  CircleCheck,
  CircleDashed,
  CircleX,
  Eye,
  Hand,
  Hourglass,
  type LucideIcon,
  Pause,
  Square,
  SquareTerminal,
} from 'lucide-react';
import { lazy, memo, Suspense, useState } from 'react';
import type { AgentActivityStep } from '../../../../shared/types/wake-hold/agent-activity';
import {
  openPhase,
  phaseLabel,
  type AgentRow as Row,
  workflowPhases,
  workflowSummary,
} from '../../../lib/agent-chat/agents/agent-rows';
import type { DisplayState } from '../../../lib/agent-chat/agents/display-state';
import {
  agentTitle,
  formatSpan,
  nowLine,
  roleLabel,
  spanOf,
} from '../../../lib/agent-chat/agents/now-line';
import { cn } from '../../../lib/utils';
import type { MessagePart } from '../stores/message-store';
import { AgentToolRegistry, resolveRegistryKey } from '../ui/agent-tool-registry';
import { bashCommandLabel } from '../ui/tool-registry-shared';

// Loaded on first use, so chat cards that only borrow describeStep don't pull in tRPC.
const CommandOutput = lazy(() =>
  import('../CommandOutput').then((module) => ({ default: module.CommandOutput })),
);

/** Rows nest under the agent that started them, but never deeper than this. */
const MAX_INDENT = 3;

const STATE_LOOK: Record<DisplayState, { icon: LucideIcon; className: string; label: string }> = {
  'needs-you': { icon: Hand, className: 'text-status-warning', label: 'Needs you' },
  'maybe-stuck': { icon: Hourglass, className: 'text-status-warning', label: 'May be stuck' },
  failed: { icon: CircleX, className: 'text-destructive', label: 'Failed' },
  working: { icon: Circle, className: 'fill-primary text-primary', label: 'Working' },
  starting: { icon: Circle, className: 'fill-primary/40 text-primary/60', label: 'Starting' },
  paused: { icon: Pause, className: 'text-muted-foreground', label: 'Paused' },
  'up-next': { icon: CircleDashed, className: 'text-muted-foreground', label: 'Up next' },
  stopped: { icon: Square, className: 'text-muted-foreground', label: 'Stopped' },
  ended: { icon: Circle, className: 'text-muted-foreground', label: 'Ended' },
  done: { icon: CircleCheck, className: 'text-muted-foreground', label: 'Done' },
};

/** A tool call in the same words the chat's own tool rows use. */
export function describeStep(step: AgentActivityStep): string {
  if (step.name === 'Bash') {
    const label = bashCommandLabel(step.input);
    if (!label) return 'Running a command';
    return step.input.description ? label : `Running ${label}`;
  }
  const meta = AgentToolRegistry[resolveRegistryKey(`tool-${step.name}`)];
  if (!meta) return `Using ${step.name.split('__').at(-1) ?? step.name}`;
  const part: MessagePart = {
    type: `tool-${step.name}`,
    state: 'input-available',
    input: step.input,
  };
  const subtitle = meta.subtitle?.(part) ?? '';
  return subtitle ? `${meta.title(part)} ${subtitle}` : meta.title(part);
}

function StateGlyph({ row }: { row: Row }) {
  const look = STATE_LOOK[row.state];
  const kindIcon =
    row.entry.kind === 'command' ? SquareTerminal : row.entry.kind === 'watcher' ? Eye : null;
  const Icon = kindIcon && row.state === 'working' ? kindIcon : look.icon;
  const small = Icon === Circle;
  return (
    <span className="flex h-5 w-4 shrink-0 items-center justify-center">
      <Icon
        className={cn(
          small ? 'size-2' : 'size-3.5',
          kindIcon && row.state === 'working' ? 'text-primary' : look.className,
        )}
        aria-label={look.label}
        role="img"
      />
    </span>
  );
}

function elapsedLabel(row: Row, now: number): string | null {
  if (row.state === 'stopped' || row.state === 'ended' || row.state === 'up-next') return null;
  const span = formatSpan(spanOf(row.entry, now));
  return row.entry.endedAt === undefined ? span : `took ${span}`;
}

type AgentRowProps = { row: Row; now: number; depth?: number };

function RowBody({ row, now }: { row: Row; now: number }) {
  const role = roleLabel(row.entry);
  const progress = row.entry.kind === 'workflow' ? workflowSummary(row) : null;
  const line = progress
    ? { text: progress, tone: 'muted' as const }
    : nowLine(row.entry, row.state, now, describeStep);
  const elapsed = elapsedLabel(row, now);
  return (
    <>
      <StateGlyph row={row} />
      <span className="block min-w-0 flex-1">
        <span className="flex items-baseline gap-2">
          <span className="min-w-0 truncate text-sm text-foreground" title={row.entry.title}>
            {agentTitle(row.entry)}
          </span>
          {role ? <span className="shrink-0 text-xs text-muted-foreground">{role}</span> : null}
          {elapsed ? (
            <span className="ml-auto shrink-0 text-xs tabular-nums text-muted-foreground">
              {elapsed}
            </span>
          ) : null}
        </span>
        <span
          className={cn(
            'block truncate text-xs',
            line.tone === 'attention' ? 'text-warning' : 'text-muted-foreground',
          )}
          title={line.text}
        >
          {line.text}
        </span>
      </span>
    </>
  );
}

const ROW_CLASS =
  'flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left hover:bg-foreground/5';

export const AgentRow = memo(function AgentRow({ row, now, depth = 0 }: AgentRowProps) {
  const [showOutput, setShowOutput] = useState(false);
  const indent = { paddingLeft: `${0.5 + Math.min(depth, MAX_INDENT) * 0.875}rem` };
  // A running command's output can be read in place.
  const hasOutput = row.entry.kind === 'command' && row.state === 'working';
  return (
    <li>
      {hasOutput ? (
        <button
          type="button"
          className={cn(
            ROW_CLASS,
            'focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring',
          )}
          style={indent}
          aria-expanded={showOutput}
          onClick={() => setShowOutput((open) => !open)}
        >
          <RowBody row={row} now={now} />
        </button>
      ) : (
        <div className={ROW_CLASS} style={indent}>
          <RowBody row={row} now={now} />
        </div>
      )}
      {hasOutput && showOutput ? (
        <div
          className="pr-2 pb-1"
          style={{ paddingLeft: `${1.75 + Math.min(depth, MAX_INDENT) * 0.875}rem` }}
        >
          <Suspense fallback={null}>
            <CommandOutput subChatId={row.subChatId} commandId={row.entry.id} />
          </Suspense>
        </div>
      ) : null}
      {row.entry.kind === 'workflow' ? (
        <WorkflowPhases row={row} now={now} depth={depth + 1} />
      ) : row.children.length > 0 ? (
        <ul>
          {row.children.map((child) => (
            <AgentRow key={child.entry.id} row={child} now={now} depth={depth + 1} />
          ))}
        </ul>
      ) : null}
    </li>
  );
});

/** A workflow's agents under their phase, with only one phase open at first: the one working,
 * else the first that failed, else the last. */
function WorkflowPhases({ row, now, depth }: { row: Row; now: number; depth: number }) {
  const phases = workflowPhases(row);
  const [picked, setPicked] = useState<number | null>(null);
  if (phases.length === 0) return null;
  const open = picked ?? openPhase(phases);
  const indent = { paddingLeft: `${0.5 + Math.min(depth, MAX_INDENT) * 0.875 + 1.5}rem` };
  return (
    <ul>
      {phases.map((phase) => (
        <li key={phase.index}>
          <button
            type="button"
            className="w-full rounded-sm py-0.5 pr-2 text-left text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            style={indent}
            aria-expanded={open === phase.index}
            onClick={() => setPicked(open === phase.index ? -1 : phase.index)}
          >
            {phaseLabel(phase)}
          </button>
          {open === phase.index ? (
            <ul>
              {phase.members.map((member) => (
                <AgentRow key={member.entry.id} row={member} now={now} depth={depth + 1} />
              ))}
            </ul>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
