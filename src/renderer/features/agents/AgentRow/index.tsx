/** One agent, workflow or command in an agent tab: a calm two-line row that opens it, with the
 * agents it started beneath it. */

import { memo } from 'react';
import type { AgentActivityStep } from '../../../../shared/types/wake-hold/agent-activity';
import {
  type AgentRow as Row,
  workflowProgress,
  workflowRail,
} from '../../../lib/agent-chat/agents/agent-rows';
import { tileOf } from '../../../lib/agent-chat/agents/kind';
import {
  agentTitle,
  elapsedLabel,
  type NowLine,
  nowLine,
  roleLabel,
} from '../../../lib/agent-chat/agents/now-line';
import { cn } from '../../../lib/utils';
import { KindTile } from '../KindTile';
import { PhaseBar } from '../PhaseBar';
import type { MessagePart } from '../stores/message-store';
import { AgentToolRegistry, resolveRegistryKey } from '../ui/agent-tool-registry';
import { bashCommandLabel } from '../ui/tool-registry-shared';

/** Rows nest under the agent that started them, but never deeper than this. */
const MAX_INDENT = 3;
/** A command that only changes folder: the CLI clips its summary before the real command. */
const BARE_CD = /^cd\s[^;&]*$/;

/** A tool call in the same words the chat's own tool rows use. */
export function describeStep(step: AgentActivityStep): string {
  if (step.name === 'Bash') return describeCommand(step.input);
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

/** Its own description, else the command without its `cd` (a bare `cd` says nothing). */
function describeCommand(input: AgentActivityStep['input']): string {
  const label = bashCommandLabel(input);
  if (label && input.description) return label;
  return !label || BARE_CD.test(label) ? 'Running a command' : `Running ${label}`;
}

type OpenRow = (row: Row) => void;
type AgentRowProps = { row: Row; now: number; depth?: number; spin?: boolean; onOpen: OpenRow };

/** Line 2: a workflow's progress with its failures in red, else the plain "what now" line. */
export function SecondLine({ row, now }: { row: Row; now: number }) {
  if (row.entry.kind === 'workflow') {
    const rail = workflowRail(row);
    const progress = workflowProgress(row, rail);
    if (progress) {
      return (
        <>
          <span className="block truncate text-sm text-muted-foreground">
            {progress.text}
            {progress.failed > 0 ? (
              <span className="text-destructive/80"> · {progress.failed} failed</span>
            ) : null}
          </span>
          <PhaseBar phases={rail} className="mt-1.5 mb-1" />
        </>
      );
    }
  }
  const line = nowLine(row.entry, row.state, now, describeStep, row.command);
  return line ? <LineText line={line} failed={row.state === 'failed'} /> : null;
}

/** Keyed by its words, so a new line fades in rather than swapping under the reader. */
function LineText({ line, failed }: { line: NowLine; failed: boolean }) {
  return (
    <span
      key={line.text}
      title={line.text}
      className={cn(
        'block truncate transition-opacity duration-150 starting:opacity-0',
        line.mono ? 'font-mono text-xs leading-5' : 'text-sm',
        line.tone === 'attention'
          ? 'text-warning'
          : failed
            ? 'text-destructive/80'
            : 'text-muted-foreground',
      )}
    >
      {line.text}
    </span>
  );
}

function RowBody({ row, now, spin }: { row: Row; now: number; spin: boolean }) {
  const role = roleLabel(row.entry);
  const elapsed = elapsedLabel(row.entry, row.state, now);
  const small = row.entry.depth > 0 || row.entry.kind === 'workflow-agent';
  return (
    <>
      <KindTile {...tileOf(row.entry, row.state, now)} size={small ? 'sm' : 'md'} spin={spin} />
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
        <SecondLine row={row} now={now} />
      </span>
    </>
  );
}

const indentOf = (depth: number) => ({
  paddingLeft: `${0.5 + Math.min(depth, MAX_INDENT) * 0.875}rem`,
});

/** One item, opening it on click; a workflow's agents wait on its own page, never inline. */
export const AgentRow = memo(function AgentRow({
  row,
  now,
  depth = 0,
  spin = false,
  onOpen,
}: AgentRowProps) {
  return (
    <li className="transition-[opacity,translate] duration-150 starting:translate-y-0.5 starting:opacity-0">
      <button
        type="button"
        className="flex w-full items-start gap-2.5 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        style={indentOf(depth)}
        onClick={() => onOpen(row)}
      >
        <RowBody row={row} now={now} spin={spin} />
      </button>
      {row.entry.kind !== 'workflow' && row.children.length > 0 ? (
        <ul>
          {row.children.map((child) => (
            <AgentRow
              key={child.entry.id}
              row={child}
              now={now}
              depth={depth + 1}
              onOpen={onOpen}
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
});
