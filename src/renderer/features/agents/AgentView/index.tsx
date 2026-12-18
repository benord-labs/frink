/** One item opened from an agent tab: an agent read as a chat, a workflow's own page, or a command
 * with its live output. Back and Esc go to the parent: an agent to its workflow, then the list. */

import { ArrowLeft, Check, X } from 'lucide-react';
import { Fragment, type KeyboardEvent, lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useStickToBottom } from 'use-stick-to-bottom';
import { ChatMarkdownRenderer } from '../../../components/chat-markdown-renderer';
import { usePrefersReducedMotion } from '../../../hooks/use-prefers-reduced-motion';
import {
  type ChatBlock,
  type ChatStep,
  chatBlocks,
} from '../../../lib/agent-chat/agents/agent-chat-blocks';
import {
  AGENT_TAB_LABEL,
  type AgentTab,
  type AgentRow as Row,
} from '../../../lib/agent-chat/agents/agent-rows';
import { LIVE_STATES } from '../../../lib/agent-chat/agents/display-state';
import { KIND_NOUN, tileOf } from '../../../lib/agent-chat/agents/kind';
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
import { AgentComposer } from '../AgentComposer';
import { AgentStop } from '../AgentStop';
import { describeStep, SecondLine } from '../AgentRow';
import { CollapsibleSteps } from '../CollapsibleSteps';
import { KindTile } from '../KindTile';
import { AgentUserMessageBubble } from '../ui/agent-user-message-bubble';
import { CopyButton } from '../ui/message-action-buttons';
import { WorkflowPage } from '../WorkflowPage';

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
    <div className="flex min-h-0 flex-1 flex-col" onKeyDown={onKeyDown}>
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

type HeaderProps = Pick<AgentViewProps, 'tab' | 'row' | 'trail' | 'now' | 'onBack' | 'onOpen'> & {
  backRef: React.RefObject<HTMLButtonElement | null>;
};

const CRUMB =
  'min-w-0 truncate rounded-sm hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring';

function Header({ tab, row, trail, now, onBack, onOpen, backRef }: HeaderProps) {
  const { entry } = row;
  const parent = trail.at(-1);
  const elapsed = elapsedLabel(entry, row.state, now);
  return (
    <div className="shrink-0 space-y-2 border-b border-border/30 px-2 pt-1.5 pb-3">
      <div className="flex items-center gap-1.5">
        <button
          ref={backRef}
          type="button"
          onClick={onBack}
          aria-label={parent ? `Back to ${agentTitle(parent.entry)}` : `Back to all ${tab}`}
          className="rounded-sm p-0.5 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        >
          <ArrowLeft className="size-4" aria-hidden />
        </button>
        <nav
          aria-label="Breadcrumb"
          className="flex min-w-0 flex-1 items-center gap-1 text-xs text-muted-foreground"
        >
          <button type="button" className={CRUMB} onClick={() => onOpen(null)}>
            {AGENT_TAB_LABEL[tab]}
          </button>
          {trail.map((ancestor) => (
            <Fragment key={ancestor.entry.id}>
              <span aria-hidden>›</span>
              <button type="button" className={CRUMB} onClick={() => onOpen(ancestor)}>
                {agentTitle(ancestor.entry)}
              </button>
            </Fragment>
          ))}
        </nav>
        <AgentStop subChatId={row.subChatId} taskId={row.entry.id} />
      </div>
      <div className="flex items-start gap-2.5 px-1">
        <KindTile {...tileOf(entry, row.state, now)} size="lg" spin />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <h3
              className="min-w-0 truncate text-sm font-medium text-foreground"
              title={entry.title}
            >
              {agentTitle(entry)}
            </h3>
            {elapsed ? (
              <span className="ml-auto shrink-0 text-xs tabular-nums text-muted-foreground">
                {elapsed}
              </span>
            ) : null}
          </div>
          {entry.kind === 'workflow' ? (
            <SecondLine row={row} now={now} />
          ) : (
            <About row={row} now={now} />
          )}
        </div>
      </div>
    </div>
  );
}

/** "critique · sonnet", plus what it is doing while it runs; a command just says what it is. */
function About({ row, now }: { row: Row; now: number }) {
  const { entry } = row;
  const command = COMMAND_KINDS.has(entry.kind);
  const noun = KIND_NOUN[entry.kind];
  const about = command
    ? [noun.charAt(0).toUpperCase() + noun.slice(1)]
    : [roleLabel(entry), entry.model];
  const line =
    !command && LIVE_STATES.has(row.state) ? nowLine(entry, row.state, now, describeStep) : null;
  const text = [...about, line?.text].filter(Boolean).join(' · ');
  if (!text) return null;
  const tone = line?.tone === 'attention' ? 'text-warning' : 'text-muted-foreground';
  return <p className={cn('truncate text-xs leading-5', tone)}>{text}</p>;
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
  return <AgentChat row={row} />;
}

/** The shell line with a Copy, then its live output; once it ends, how it ended. */
function CommandBody({ row }: { row: Row }) {
  return (
    <>
      {row.command ? (
        <div className="flex items-center gap-2 rounded-lg border border-border/60 bg-muted/30 py-0.5 pr-0.5 pl-2.5 font-mono text-xs leading-5">
          <span className="self-start py-1.5 text-warning" aria-hidden>
            $
          </span>
          <code className="min-w-0 flex-1 py-1.5 whitespace-pre-wrap break-all text-foreground">
            {row.command}
          </code>
          <CopyButton text={row.command} label="Copy command" />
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
  // Its own page shows the whole result, unless that is only the title again.
  const done = row.state === 'done' && entry.result && !repeatsTitle(entry.title, entry.result);
  const result = done ? entry.result : null;
  const text = failed ? entry.error : result;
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
