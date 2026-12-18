/** One item opened from an agent tab: an agent read as a chat, a workflow's own page, or a command
 * with its live output. Back and Esc go to the parent: an agent to its workflow, then the list. */

import { ArrowLeft, Check, ChevronRight, X } from 'lucide-react';
import { Fragment, type KeyboardEvent, lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useStickToBottom } from 'use-stick-to-bottom';
import { ChatMarkdownRenderer } from '../../../components/chat-markdown-renderer';
import { usePrefersReducedMotion } from '../../../hooks/use-prefers-reduced-motion';
import {
  type ChatBlock,
  type ChatStep,
  chatBlocks,
} from '../../../lib/agent-chat/agents/agent-chat-blocks';
import type { AgentTab, AgentRow as Row } from '../../../lib/agent-chat/agents/agent-rows';
import { avatarSeed, hasAvatar } from '../../../lib/agent-chat/agents/avatar';
import {
  FAILURE_RED,
  LIVE_STATES,
  STATE_LABEL,
} from '../../../lib/agent-chat/agents/display-state';
import {
  agentTitle,
  COMMAND_KINDS,
  repeatsTitle,
  elapsedLabel,
  nowLine,
  roleLabel,
} from '../../../lib/agent-chat/agents/now-line';
import { trpc } from '../../../lib/trpc';
import { cn } from '../../../lib/utils';
import { AgentAvatar } from '../AgentAvatar';
import { AgentComposer } from '../AgentComposer';
import { AgentStop } from '../AgentStop';
import { describeStep } from '../AgentRow';
import { CollapsibleSteps } from '../CollapsibleSteps';
import { AgentUserMessageBubble } from '../ui/agent-user-message-bubble';
import { CopyButton } from '../ui/message-action-buttons';
import { WorkflowPage, WorkflowProgress } from '../WorkflowPage';

const CommandOutput = lazy(() =>
  import('../CommandOutput').then((module) => ({ default: module.CommandOutput })),
);

/** A live agent's transcript is re-read this often while its view is open. */
const POLL_MS = 1_500;

type AgentViewProps = {
  /** The tab it opened in, the first step of its breadcrumb. */
  tab: AgentTab;
  row: Row;
  /** The rows above it, outermost first: the workflow an agent belongs to. */
  trail: readonly Row[];
  chatId: string;
  now: number;
  onBack: () => void;
  /** Opens a row, or the list for null. */
  onOpen: (row: Row | null) => void;
};

export function AgentView({ tab, row, trail, chatId, now, onBack, onOpen }: AgentViewProps) {
  const backRef = useRef<HTMLButtonElement>(null);
  const reducedMotion = usePrefersReducedMotion();
  const { scrollRef, contentRef } = useStickToBottom({
    initial: 'instant',
    resize: reducedMotion ? 'instant' : 'smooth',
  });
  // Focus lands here so Esc reaches this view, never the chat's own Esc (which stops the turn).
  useEffect(() => backRef.current?.focus(), []);
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    onBack();
  };
  return (
    <div className={cn('flex min-h-0 flex-1 flex-col', FAILURE_RED)} onKeyDown={onKeyDown}>
      <Header
        tab={tab}
        row={row}
        trail={trail}
        now={now}
        onBack={onBack}
        onOpen={onOpen}
        backRef={backRef}
      />
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto">
        <div ref={contentRef} className="space-y-3 px-3 py-3">
          <AgentBody row={row} chatId={chatId} now={now} onOpen={onOpen} />
          <Unread row={row} />
          <Attention row={row} now={now} />
        </div>
      </div>
      {acceptsMessages(row) ? (
        <AgentComposer
          subChatId={row.subChatId}
          agentId={row.entry.id}
          title={agentTitle(row.entry)}
        />
      ) : null}
    </div>
  );
}

/** Agents that run inside the chat's own session read the user's messages; a workflow's script,
 * a command and a finished agent can't. */
function acceptsMessages(row: Row): boolean {
  const { kind } = row.entry;
  return (kind === 'agent' || kind === 'workflow-agent') && LIVE_STATES.has(row.state);
}

/** Messages the agent has not read yet: it reads them after its current step. */
function Unread({ row }: { row: Row }) {
  const unread = row.entry.unread ?? [];
  if (unread.length === 0) return null;
  const live = LIVE_STATES.has(row.state);
  return (
    <section aria-label="Not read yet" className="space-y-1.5">
      {unread.map((message) => (
        <AgentUserMessageBubble
          key={message.id}
          flat
          messageId={`agent:${row.entry.id}:unread:${message.id}`}
          textContent={message.text}
        />
      ))}
      <p className="text-right text-xs text-muted-foreground">
        {live ? 'It reads this after its current step.' : 'It finished before reading this.'}
      </p>
    </section>
  );
}

type HeaderProps = Pick<AgentViewProps, 'tab' | 'row' | 'trail' | 'now' | 'onBack' | 'onOpen'> & {
  backRef: React.RefObject<HTMLButtonElement | null>;
};

const QUIET_BUTTON =
  'rounded-md text-muted-foreground hover:bg-foreground/5 hover:text-foreground focus-visible:bg-foreground/10 focus-visible:text-foreground focus-visible:outline-none';

/** Back, the workflow it belongs to, its avatar and title, then "role · model · age", all on the
 * title's first line; a workflow's progress runs along its bottom edge. */
function Header({ tab, row, trail, now, onBack, onOpen, backRef }: HeaderProps) {
  const { entry } = row;
  const parent = trail.at(-1);
  const meta = [roleLabel(entry), entry.model, elapsedLabel(entry, row.state, now)];
  return (
    <div className="relative flex min-h-10 shrink-0 items-start gap-2 border-b border-border/30 py-2 pr-3.5 pl-2">
      <button
        ref={backRef}
        type="button"
        onClick={onBack}
        aria-label={parent ? `Back to ${agentTitle(parent.entry)}` : `Back to all ${tab}`}
        className={cn(QUIET_BUTTON, 'flex size-6 shrink-0 items-center justify-center')}
      >
        <ArrowLeft className="size-4" aria-hidden />
      </button>
      {trail.length > 0 ? (
        <nav
          aria-label="Breadcrumb"
          className="-ml-1 flex h-6 min-w-0 shrink items-center gap-1 text-sm text-muted-foreground"
        >
          {trail.map((ancestor) => (
            <Fragment key={ancestor.entry.id}>
              <button
                type="button"
                className={cn(QUIET_BUTTON, 'min-w-0 truncate px-1')}
                onClick={() => onOpen(ancestor)}
              >
                {agentTitle(ancestor.entry)}
              </button>
              <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
            </Fragment>
          ))}
        </nav>
      ) : null}
      {hasAvatar(entry) ? <AgentAvatar seed={avatarSeed(entry)} line="text-sm leading-6" /> : null}
      <h3
        className="line-clamp-2 min-w-0 flex-1 text-sm leading-6 font-medium break-words text-foreground"
        title={entry.title}
      >
        {agentTitle(entry)}
      </h3>
      <span className="min-w-0 max-w-2/5 truncate text-xs leading-6 tabular-nums text-muted-foreground">
        <span className="sr-only">{STATE_LABEL[row.state]} </span>
        {meta.filter(Boolean).join(' · ')}
      </span>
      <AgentStop subChatId={row.subChatId} taskId={row.entry.id} />
      {entry.kind === 'workflow' ? <WorkflowProgress row={row} /> : null}
    </div>
  );
}

/** Under its messages, what needs a look: its OK on a step, a retry, or that it may be stuck. */
function Attention({ row, now }: { row: Row; now: number }) {
  const line = nowLine(row.entry, row.state, now, describeStep);
  if (line?.tone !== 'attention') return null;
  return (
    <p role="status" className="text-sm text-warning">
      {row.state === 'needs-you' ? `${line.text}. Allow or deny it in the main chat.` : line.text}
    </p>
  );
}

function AgentBody({
  row,
  chatId,
  now,
  onOpen,
}: Pick<AgentViewProps, 'row' | 'chatId' | 'now' | 'onOpen'>) {
  const { entry } = row;
  if (entry.kind === 'workflow') {
    return <WorkflowPage row={row} chatId={chatId} now={now} onOpen={onOpen} />;
  }
  if (COMMAND_KINDS.has(entry.kind)) return <CommandBody row={row} />;
  return (
    <>
      <AgentChat row={row} />
      <Progress row={row} now={now} />
    </>
  );
}

/** Under its messages, what it is doing now; once it settles the header's age says how long. */
function Progress({ row, now }: { row: Row; now: number }) {
  const { entry, state } = row;
  if (!LIVE_STATES.has(state)) return null;
  const line = nowLine(entry, state, now, describeStep);
  if (line?.tone !== 'muted') return null;
  return (
    <p className={cn('text-sm text-muted-foreground', state === 'working' && 'shimmer-text')}>
      {line.text}
    </p>
  );
}

/** The shell line, copied from a button that shows on hover, then its live output; once it ends,
 * how it ended. */
function CommandBody({ row }: { row: Row }) {
  return (
    <>
      {row.command ? (
        <div className="group flex items-start gap-2 px-2.5 font-mono text-xs leading-5">
          <code className="min-w-0 flex-1 py-1.5 whitespace-pre-wrap break-all text-foreground">
            <span className="select-none text-muted-foreground">$ </span>
            {row.command}
          </code>
          <span className="opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100">
            <CopyButton text={row.command} label="Copy command" />
          </span>
        </div>
      ) : null}
      {LIVE_STATES.has(row.state) ? (
        <Suspense fallback={null}>
          <CommandOutput subChatId={row.subChatId} commandId={row.entry.id} showRuntime={false} />
        </Suspense>
      ) : (
        <Outcome row={row} />
      )}
    </>
  );
}

function AgentChat({ row }: { row: Row }) {
  const live = LIVE_STATES.has(row.state);
  const { data, refetch } = trpc.socket.getAgentTranscript.useQuery(
    { subChatId: row.subChatId, agentId: row.entry.id },
    { refetchInterval: live ? POLL_MS : false },
  );
  // Its last words land just before it settles, after the last poll: read once more when it ends.
  useEffect(() => {
    if (!live) void refetch();
  }, [live, refetch]);
  if (!data) return null;
  const blocks = data.ok ? chatBlocks(data.entries) : [];
  if (!data.ok || blocks.length === 0) return <Fallback row={row} live={live} />;
  return (
    <>
      {data.truncatedHead ? (
        <p className="text-xs text-muted-foreground">Earlier messages are left out.</p>
      ) : null}
      {blocks.map((block) => (
        <ChatBlockView key={block.id} block={block} agentId={row.entry.id} live={live} />
      ))}
      {row.state === 'failed' ? <Outcome row={row} /> : null}
    </>
  );
}

function ChatBlockView({
  block,
  agentId,
  live,
}: {
  block: ChatBlock;
  agentId: string;
  live: boolean;
}) {
  if (block.kind === 'user') {
    return (
      <AgentUserMessageBubble
        flat
        messageId={`agent:${agentId}:${block.id}`}
        textContent={block.text}
      />
    );
  }
  if (block.kind === 'text') return <ChatMarkdownRenderer content={block.text} />;
  return (
    <CollapsibleSteps
      label={`${block.steps.length} ${block.steps.length === 1 ? 'step' : 'steps'}`}
    >
      <ol>
        {block.steps.map((step) => (
          <ToolStep key={step.id} step={step} running={live && step.output === undefined} />
        ))}
      </ol>
    </CollapsibleSteps>
  );
}

function ToolStep({ step, running }: { step: ChatStep; running: boolean }) {
  const [open, setOpen] = useState(false);
  const hasOutput = Boolean(step.output);
  return (
    <li>
      <button
        type="button"
        disabled={!hasOutput}
        onClick={() => setOpen((value) => !value)}
        aria-expanded={hasOutput ? open : undefined}
        className="flex w-full items-center gap-1.5 rounded-sm px-2 py-0.5 text-left text-xs text-muted-foreground enabled:hover:text-foreground focus-visible:bg-foreground/10 focus-visible:text-foreground focus-visible:outline-none"
      >
        <StepMark step={step} running={running} />
        <span className="min-w-0 truncate">{describeStep(step)}</span>
      </button>
      {open && step.output ? (
        <pre className="mx-2 my-1 max-h-60 overflow-auto whitespace-pre-wrap rounded-md bg-foreground/5 p-2 font-mono text-xs text-muted-foreground">
          {step.output}
        </pre>
      ) : null}
    </li>
  );
}

function StepMark({ step, running }: { step: ChatStep; running: boolean }) {
  if (step.isError) return <X className="size-3 shrink-0 text-destructive" aria-label="Failed" />;
  if (step.output !== undefined) return <Check className="size-3 shrink-0" aria-label="Done" />;
  return (
    <span className="size-3 shrink-0 text-center" aria-label={running ? 'Running' : 'No result'}>
      ·
    </span>
  );
}

/** When its transcript can't be read: the brief from its call, and how it ended. */
function Fallback({ row, live }: { row: Row; live: boolean }) {
  const { entry } = row;
  return (
    <>
      {entry.prompt ? (
        <AgentUserMessageBubble
          flat
          messageId={`agent:${entry.id}:brief`}
          textContent={entry.prompt}
        />
      ) : null}
      <p className="text-xs text-muted-foreground">
        {live ? 'Its first steps show up here.' : 'Frink can’t read this agent’s messages.'}
      </p>
      <Outcome row={row} />
    </>
  );
}

function Outcome({ row }: { row: Row }) {
  const { entry } = row;
  const failed = row.state === 'failed';
  // Its own page shows the whole result, unless that is only the title again.
  const done = row.state === 'done' && entry.result && !repeatsTitle(entry.title, entry.result);
  const result = done ? entry.result : null;
  const text = failed ? entry.error : result;
  if (!text) return null;
  return (
    <section aria-label={failed ? 'Error' : 'Result'}>
      <p
        className={cn(
          'whitespace-pre-wrap text-sm',
          failed ? 'text-destructive' : 'text-foreground',
        )}
      >
        {failed ? `Failed: ${text}` : text}
      </p>
    </section>
  );
}
