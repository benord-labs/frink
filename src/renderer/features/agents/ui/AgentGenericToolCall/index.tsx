import { useAtomValue } from 'jotai';
import { Wrench } from 'lucide-react';
import { memo, type ReactNode, useState } from 'react';
import {
  type LaunchedTask,
  launchedTaskAtomFamily,
} from '../../../../lib/agent-chat/agents/agents-atoms';
import { COMMAND_KINDS } from '../../../../lib/agent-chat/agents/now-line';
import { useRevealedCard } from '../../../../lib/agent-chat/agents/reveal-card';
import { AgentStop } from '../../AgentStop';
import { CommandOutput } from '../../CommandOutput';
import { OpenInAgents } from '../../OpenInAgents';
import type { MessagePart } from '../../stores/message-store';
import { AgentToolCall } from '../agent-tool-call';
import { getToolStatus } from '../agent-tool-registry';

/**
 * Input keys a tool may carry a human label under, in preference order. Deliberately generic — this
 * card exists precisely for tools nothing knows the shape of.
 */
const SUBTITLE_KEYS = ['description', 'prompt', 'path', 'query', 'command'] as const;

const CAMEL_BOUNDARY = /([a-z0-9])([A-Z])/g;
const UNDERSCORE = /_/g;
const WHITESPACE = /\s+/;
const MAX_SUBTITLE_LENGTH = 60;

/**
 * Turn a machine tool name into a readable phrase: `SubagentStarted` → `Subagent started`,
 * `codex_imageGeneration` → `Codex image generation`.
 */
export function humanizeToolName(name: string): string {
  const words = name
    .replace(CAMEL_BOUNDARY, '$1 $2')
    .replace(UNDERSCORE, ' ')
    .trim()
    .split(WHITESPACE);
  const [first, ...rest] = words;
  if (!first) return name;
  return [
    first.charAt(0).toUpperCase() + first.slice(1),
    ...rest.map((word) => word.toLowerCase()),
  ].join(' ');
}

/** First stringy, human-meaningful value the tool input carries, truncated for the card. */
export function firstSubtitle(input: Record<string, unknown> | undefined): string | undefined {
  for (const key of SUBTITLE_KEYS) {
    const value = input?.[key];
    if (typeof value === 'string' && value.length > 0) {
      return value.length > MAX_SUBTITLE_LENGTH
        ? `${value.slice(0, MAX_SUBTITLE_LENGTH - 3)}...`
        : value;
    }
  }
  return undefined;
}

/** AgentToolCall never renders `isError`, so a failure reaches the reader through the subtitle:
 * the error first, else what the input says, else the launched task's title. */
function cardLabels(part: MessagePart, launched: LaunchedTask | null) {
  const toolName = part.toolName ?? part.type?.replace('tool-', '') ?? 'Tool';
  const subtitle = part.errorText ?? firstSubtitle(part.input) ?? launched?.title;
  return { title: humanizeToolName(toolName), subtitle };
}

/**
 * Fallback card for a tool part that no registry entry and no MCP parser claims.
 *
 * The previous fallback was a bare text line carrying no state at all, so any tool Frink had not been
 * taught about rendered as inert grey text — indistinguishable whether it was running, finished or
 * failed. Every unmapped provider tool lands here, so this is the renderer-side half of "an unknown
 * tool must still fail VISIBLY": it gets the same shimmer-while-pending treatment as a known tool.
 */
export const AgentGenericToolCall = memo(function AgentGenericToolCall({
  part,
  subChatId,
  chatStatus,
}: {
  part: MessagePart;
  /** The chat this card is in. A fork's copy of it is in another than the one it was launched from. */
  subChatId: string;
  chatStatus?: string;
}) {
  const { isPending: statusPending, isError } = getToolStatus(part, chatStatus);
  // A background launch (e.g. Workflow) settles its part at launch; main's agent record is the truth.
  const launched = useAtomValue(launchedTaskAtomFamily(part.toolCallId ?? ''));
  const taskRunning = launched?.running ?? false;
  const isPending = statusPending || taskRunning;
  const { title, subtitle } = cardLabels(part, launched);
  const card = (
    <AgentToolCall
      icon={Wrench}
      title={title}
      subtitle={subtitle}
      isPending={isPending}
      isError={isError}
    />
  );
  if (!launched || !part.toolCallId) return card;
  if (COMMAND_KINDS.has(launched.kind)) {
    return (
      <WatchCard toolCallId={part.toolCallId} subChatId={subChatId} launched={launched}>
        {card}
      </WatchCard>
    );
  }
  return (
    <LaunchedCard
      toolCallId={part.toolCallId}
      subChatId={subChatId}
      launched={launched}
      label={subtitle || title}
    >
      {card}
    </LaunchedCard>
  );
});

/** A card whose call left an agent or workflow running: the status line can scroll to it, and it
 * opens in its tab. */
function LaunchedCard({
  toolCallId,
  subChatId,
  launched,
  label,
  children,
}: {
  toolCallId: string;
  subChatId: string;
  launched: LaunchedTask;
  label: string;
  children: ReactNode;
}) {
  const cardRef = useRevealedCard<HTMLDivElement>(toolCallId, subChatId);
  return (
    <div ref={cardRef} className="flex items-start gap-1">
      <div className="min-w-0 flex-1">{children}</div>
      <OpenInAgents subChatId={launched.subChatId} agentId={launched.id} label={label} />
    </div>
  );
}

/** A command left running without a Bash card, such as a monitor's watch: while it runs, the card
 * opens to its live output and a Stop, and the status line opens it. */
function WatchCard({
  toolCallId,
  subChatId,
  launched,
  children,
}: {
  toolCallId: string;
  subChatId: string;
  launched: LaunchedTask;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const cardRef = useRevealedCard<HTMLDivElement>(toolCallId, subChatId, () => setOpen(true));
  if (!launched.running) return <div ref={cardRef}>{children}</div>;
  return (
    <div ref={cardRef}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="block w-full rounded-md text-left hover:bg-foreground/5 focus:outline-hidden focus-visible:ring-1 focus-visible:ring-foreground/30"
      >
        {children}
      </button>
      {open ? (
        <div className="px-2">
          <CommandOutput
            subChatId={launched.subChatId}
            commandId={launched.id}
            action={<AgentStop subChatId={launched.subChatId} taskId={launched.id} />}
          />
        </div>
      ) : null}
    </div>
  );
}
