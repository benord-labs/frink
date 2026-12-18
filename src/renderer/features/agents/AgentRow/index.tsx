/** One agent, workflow or command in an agent tab: a calm two-line row that opens it, with the
 * agents it started beneath it. */

import { Fragment, memo, useRef } from 'react';
import type { AgentActivityStep } from '../../../../shared/types/wake-hold/agent-activity';
import {
  askingIn,
  needsOkText,
  type AgentRow as Row,
  workflowProgress,
} from '../../../lib/agent-chat/agents/agent-rows';
import { avatarSeed, hasAvatar } from '../../../lib/agent-chat/agents/avatar';
import { LIVE_STATES, STATE_LABEL } from '../../../lib/agent-chat/agents/display-state';
import {
  agentTitle,
  COMMAND_KINDS,
  elapsedLabel,
  type NowLine,
  nowLine,
  roleLabel,
} from '../../../lib/agent-chat/agents/now-line';
import { trpc } from '../../../lib/trpc';
import { cn } from '../../../lib/utils';
import { AgentAvatar } from '../AgentAvatar';
import { useOnScreen } from '../CommandOutput';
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
type AgentRowProps = {
  row: Row;
  now: number;
  depth?: number;
  /** A quiet sweep over its live line; only a few rows on screen get one. */
  shimmer?: boolean;
  onOpen: OpenRow;
};

/** Line 2: a workflow's progress, a live command's newest output, else the plain "what now" line. */
function SecondLine({ row, now, shimmer }: { row: Row; now: number; shimmer: boolean }) {
  if (row.entry.kind === 'workflow') return <WorkflowLine row={row} />;
  const line = nowLine(row.entry, row.state, now, describeStep, row.command);
  const liveCommand = COMMAND_KINDS.has(row.entry.kind) && LIVE_STATES.has(row.state);
  if (liveCommand && line?.tone !== 'attention') {
    return <CommandTail row={row} fallback={line} shimmer={shimmer} />;
  }
  return line ? <LineText line={line} failed={row.state === 'failed'} shimmer={shimmer} /> : null;
}

/** "Needs your OK: security · 1 failed · Critique · 1 of 4 done": most important first, so a cut
 * only ever takes the progress. */
function WorkflowLine({ row }: { row: Row }) {
  const progress = workflowProgress(row);
  const asking = askingIn(row);
  const parts = [
    { text: asking.length > 0 ? needsOkText(asking) : '', tone: 'text-warning' },
    { text: progress?.failed ? `${progress.failed} failed` : '', tone: 'text-destructive' },
    { text: progress?.text ?? '', tone: undefined },
  ].filter((part) => part.text);
  if (parts.length === 0) return null;
  return (
    <span className="block truncate text-sm text-muted-foreground">
      {parts.map((part, index) => (
        <Fragment key={part.text}>
          {index > 0 ? ' · ' : null}
          <span className={part.tone}>{part.text}</span>
        </Fragment>
      ))}
    </span>
  );
}

const COMMAND_POLL_MS = 1_000;

/** A running command's newest output line, else its shell line; polled only while it runs. */
function CommandTail({
  row,
  fallback,
  shimmer,
}: {
  row: Row;
  fallback: NowLine | null;
  shimmer: boolean;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  // Only a row in view asks for its command's newest line.
  const onScreen = useOnScreen(ref);
  const { data } = trpc.socket.getCommandOutput.useQuery(
    { subChatId: row.subChatId, commandId: row.entry.id },
    {
      enabled: onScreen,
      refetchInterval: (query) => (query.state.data ? COMMAND_POLL_MS : false),
    },
  );
  const last = data?.text?.trimEnd().split('\n').at(-1)?.trim();
  const empty: NowLine | null = data?.text === '' ? { text: 'No output yet', tone: 'muted' } : null;
  const line: NowLine | null = last
    ? { text: last, tone: 'muted', mono: true }
    : (fallback ?? empty);
  return (
    <span ref={ref} className="contents">
      {line ? <LineText line={line} failed={false} shimmer={shimmer && !line.mono} /> : null}
    </span>
  );
}

/** Keyed by its words, so a new line fades in rather than swapping under the reader. */
function LineText({ line, failed, shimmer }: { line: NowLine; failed: boolean; shimmer: boolean }) {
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
            ? 'text-destructive'
            : 'text-muted-foreground',
        shimmer && line.tone === 'muted' && 'shimmer-text',
      )}
    >
      {line.text}
    </span>
  );
}

/** Line 1: the title, and on the right "Explore · 55m", the role giving way before the title. */
function RowBody({ row, now, shimmer }: { row: Row; now: number; shimmer: boolean }) {
  const role = roleLabel(row.entry);
  const elapsed = elapsedLabel(row.entry, row.state, now);
  return (
    <>
      {hasAvatar(row.entry) ? <AgentAvatar seed={avatarSeed(row.entry)} line="text-sm" /> : null}
      <span className="block min-w-0 flex-1">
        <span className="sr-only">{STATE_LABEL[row.state]}</span>
        <span className="flex items-baseline gap-2">
          {/* A finished item's title recedes, so what still runs stands out without a badge. */}
          <span
            className={cn(
              'min-w-0 truncate text-sm',
              LIVE_STATES.has(row.state) ? 'text-foreground' : 'text-muted-foreground',
            )}
            title={row.entry.title}
          >
            {agentTitle(row.entry)}
          </span>
          {role || elapsed ? (
            <span className="ml-auto flex shrink-0 gap-1 text-xs tabular-nums text-muted-foreground">
              {role ? (
                // A narrow panel gives the title the room; the item's header still names the role.
                <span className="flex min-w-0 gap-1 @max-[24rem]/side-panel:hidden">
                  <span className="max-w-24 truncate">{role}</span>
                  {elapsed ? <span>·</span> : null}
                </span>
              ) : null}
              {elapsed}
            </span>
          ) : null}
        </span>
        <SecondLine row={row} now={now} shimmer={shimmer} />
      </span>
    </>
  );
}

/** A nested row starts under its parent's title, past the parent's avatar. */
const indentOf = (depth: number) => ({
  paddingLeft: `${0.5 + Math.min(depth, MAX_INDENT) * 1.875}rem`,
});

/** One item, opening it on click; a workflow's agents wait on its own page, never inline. */
export const AgentRow = memo(function AgentRow({
  row,
  now,
  depth = 0,
  shimmer = false,
  onOpen,
}: AgentRowProps) {
  return (
    <li className="transition-[opacity,translate] duration-150 starting:translate-y-0.5 starting:opacity-0">
      <button
        type="button"
        className="flex w-full items-start gap-2.5 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-foreground/5 focus-visible:bg-foreground/10 focus-visible:outline-none"
        style={indentOf(depth)}
        onClick={() => onOpen(row)}
      >
        <RowBody row={row} now={now} shimmer={shimmer} />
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
