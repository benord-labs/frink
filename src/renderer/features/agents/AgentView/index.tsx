/** One agent opened from the Agents tab, read as a chat: what it was asked, what it said, and its
 * tool steps folded between, read from its own transcript while it runs. Esc goes back to the list. */

import { ArrowLeft, Check, X } from 'lucide-react';
import { type KeyboardEvent, lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useStickToBottom } from 'use-stick-to-bottom';
import { ChatMarkdownRenderer } from '../../../components/chat-markdown-renderer';
import { usePrefersReducedMotion } from '../../../hooks/use-prefers-reduced-motion';
import {
  type ChatBlock,
  type ChatStep,
  chatBlocks,
} from '../../../lib/agent-chat/agents/agent-chat-blocks';
import type { AgentRow as Row } from '../../../lib/agent-chat/agents/agent-rows';
import { LIVE_STATES } from '../../../lib/agent-chat/agents/display-state';
import {
  agentTitle,
  formatSpan,
  nowLine,
  roleLabel,
  spanOf,
} from '../../../lib/agent-chat/agents/now-line';
import { trpc } from '../../../lib/trpc';
import { cn } from '../../../lib/utils';
import { AgentComposer } from '../AgentComposer';
import { AgentStop } from '../AgentStop';
import { describeStep, StateGlyph, WorkflowPhases } from '../AgentRow';
import { CollapsibleSteps } from '../CollapsibleSteps';
import { AgentUserMessageBubble } from '../ui/agent-user-message-bubble';

const CommandOutput = lazy(() =>
  import('../CommandOutput').then((module) => ({ default: module.CommandOutput })),
);

/** A live agent's transcript is re-read this often while its view is open. */
const POLL_MS = 1_500;

type AgentViewProps = {
  row: Row;
  now: number;
  onBack: () => void;
  onOpen: (row: Row) => void;
};

export function AgentView({ row, now, onBack, onOpen }: AgentViewProps) {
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
    <div className="flex min-h-0 flex-1 flex-col" onKeyDown={onKeyDown}>
      <Header row={row} now={now} onBack={onBack} backRef={backRef} />
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto">
        <div ref={contentRef} className="space-y-3 px-3 py-3">
          <AgentBody row={row} now={now} onOpen={onOpen} />
          <Unread row={row} />
          {row.state === 'needs-you' ? (
            <p role="status" className="text-xs text-warning">
              It’s waiting for your OK on a step. Answer the request in the chat to let it go on.
            </p>
          ) : null}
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

type HeaderProps = {
  row: Row;
  now: number;
  onBack: () => void;
  backRef: React.RefObject<HTMLButtonElement | null>;
};

function Header({ row, now, onBack, backRef }: HeaderProps) {
  const { entry } = row;
  const about = [roleLabel(entry), entry.model].filter(Boolean).join(' · ');
  return (
    <div className="flex shrink-0 items-start gap-2 border-b border-border/30 px-2 py-2">
      <button
        ref={backRef}
        type="button"
        onClick={onBack}
        aria-label="Back to all agents"
        className="rounded-sm p-0.5 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
      >
        <ArrowLeft className="size-4" aria-hidden />
      </button>
      <StateGlyph row={row} />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <h3 className="min-w-0 truncate text-sm font-medium text-foreground" title={entry.title}>
            {agentTitle(entry)}
          </h3>
          {about ? (
            <span className="ml-auto shrink-0 text-xs text-muted-foreground">{about}</span>
          ) : null}
        </div>
        <p className="truncate text-xs text-muted-foreground">{headerLine(row, now)}</p>
      </div>
      <AgentStop subChatId={row.subChatId} taskId={row.entry.id} />
    </div>
  );
}

function headerLine(row: Row, now: number): string {
  const { entry } = row;
  const parts = [nowLine(entry, row.state, now, describeStep).text];
  if (LIVE_STATES.has(row.state)) parts.push(formatSpan(spanOf(entry, now)));
  else if (entry.endedAt) parts.push(`took ${formatSpan(spanOf(entry, now))}`);
  return parts.join(' · ');
}

function AgentBody({ row, now, onOpen }: { row: Row; now: number; onOpen: (row: Row) => void }) {
  const { entry } = row;
  if (entry.kind === 'workflow') {
    return <WorkflowPhases row={row} now={now} depth={0} onOpen={onOpen} />;
  }
  if (entry.kind === 'command' || entry.kind === 'watcher' || entry.kind === 'background-task') {
    return LIVE_STATES.has(row.state) ? (
      <Suspense fallback={null}>
        <CommandOutput subChatId={row.subChatId} commandId={entry.id} />
      </Suspense>
    ) : (
      <Outcome row={row} />
    );
  }
  return <AgentChat row={row} />;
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
      <AgentUserMessageBubble messageId={`agent:${agentId}:${block.id}`} textContent={block.text} />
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
        className="flex w-full items-center gap-1.5 rounded-sm px-2 py-0.5 text-left text-xs text-muted-foreground enabled:hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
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
        <AgentUserMessageBubble messageId={`agent:${entry.id}:brief`} textContent={entry.prompt} />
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
  const text = failed ? entry.error : row.state === 'done' ? entry.result : undefined;
  if (!text) return null;
  return (
    <section aria-label={failed ? 'Error' : 'Result'}>
      <h4
        className={cn(
          'pb-0.5 text-xs font-medium',
          failed ? 'text-destructive' : 'text-muted-foreground',
        )}
      >
        {failed ? 'Error' : 'Result'}
      </h4>
      <p className="whitespace-pre-wrap text-sm text-foreground">{text}</p>
    </section>
  );
}
