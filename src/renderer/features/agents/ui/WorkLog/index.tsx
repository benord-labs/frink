import { atom, useAtomValue } from 'jotai';
import { Fragment, type ReactNode, useMemo } from 'react';
import { z } from 'zod';
import { connectedName, connectedToolWords } from '../../../../../shared/lib/frink-tool-words';
import { COMMAND_KINDS } from '../../../../lib/agent-chat/agents/now-line';
import {
  type IndexedPart,
  newestPending,
  type WorkLogSegment,
} from '../../../../lib/agent-chat/work-log/segment-work-log';
import {
  asOngoing,
  briefPhrase,
  commandDescription,
  finishedRunLabel,
  liveRunLabel,
  runLeadIns,
} from '../../../../lib/agent-chat/work-log/run-label';
import { STEP_WORDS } from '../../../../../shared/lib/work-log/step-words';
import { summarizeWorkRun } from '../../../../../shared/lib/work-log/summarize-work-run';
import { agentActivityAtomFamily } from '../../../../lib/stores/active-transport-registry';
import { useBotColour } from '../../../../lib/bot/bot-chat';
import { BotDoing } from '../../bot-chat/BotReply';
import {
  groupExploringTools,
  groupTaskTools,
  isExploringGroup,
  isTaskGroup,
} from '../../main/active-chat/utils';
import type { MessagePart } from '../../stores/message-store';
import { humanizeToolName } from '../AgentGenericToolCall';
import { AgentExploringGroup } from '../agent-exploring-group';
import { AgentTaskToolsGroup } from '../agent-task-tools';
import {
  AgentToolRegistry,
  getToolStatus,
  parseMcpToolType,
  resolveRegistryKey,
} from '../agent-tool-registry';
import { WorkRun } from '../WorkRun';

type RunContext = {
  chatStatus: string;
  subChatId: string;
  nestedToolIds: Set<string>;
  /** Renders one part as its full card; `index` is its position in the message. */
  renderPart: (part: MessagePart, index: number) => ReactNode;
};

type WorkLogProps = RunContext & {
  segments: readonly WorkLogSegment<MessagePart>[];
  /** Set while this message streams, so its unfinished last run reads live. */
  isLive: boolean;
};

type RunProps = RunContext & { entries: readonly IndexedPart<MessagePart>[]; isActive: boolean };

/** `running` is the run's newest unfinished step while the message streams, which keeps its cards
 * live; the row itself also stays live while it is the message's newest work. */
type WorkLogRunProps = Omit<RunProps, 'isActive'> & {
  running: MessagePart | undefined;
  isLive: boolean;
  leadIn: readonly MessagePart[];
};

function registryEntry(part: MessagePart) {
  const key = resolveRegistryKey(part.type);
  return key in AgentToolRegistry ? AgentToolRegistry[key] : undefined;
}

/** File tools' card titles name only the file; the live line also needs the verb. */
const LIVE_FILE_VERBS = new Map([
  ['tool-Edit', STEP_WORDS.Edit.running],
  ['tool-NotebookEdit', STEP_WORDS.Edit.running],
  ['tool-Write', STEP_WORDS.Write.running],
]);

/** The step in flight: its own description when the agent wrote one, else the registry title its
 * card reads, whose pending titles are present tense. */
function liveStepLabel(part: MessagePart): string {
  const verb = LIVE_FILE_VERBS.get(part.type);
  const file = part.input?.file_path ?? part.input?.notebook_path;
  if (verb && file) return `${verb} ${String(file).split('/').pop()}`;
  const description = commandDescription(part);
  if (description) return asOngoing(briefPhrase(description) ?? description);
  const meta = registryEntry(part);
  if (meta) return [meta.title(part), meta.subtitle?.(part)].filter(Boolean).join(' ');
  const mcp = parseMcpToolType(part.type);
  if (mcp) return `${connectedName(mcp.serverName)} · ${mcp.displayName}`;
  return humanizeToolName(part.toolName ?? part.type.replace('tool-', ''));
}

/** The same in the bot's chat, where no tool goes by its own name. */
function botStepLabel(part: MessagePart): string {
  const action = z.string().safeParse(part.input?.action).data;
  return connectedToolWords(part.type.replace('tool-', ''), action) ?? liveStepLabel(part);
}

/** A run's full cards, grouped exactly as the transcript groups them outside a run. */
function WorkRunBody({
  entries,
  isActive,
  chatStatus,
  subChatId,
  nestedToolIds,
  renderPart,
}: RunProps) {
  const indexOf = new Map(entries.map(({ part, index }) => [part, index]));
  const parts = entries.map(({ part }) => part);
  const items = groupExploringTools(groupTaskTools(parts, nestedToolIds), nestedToolIds);
  return items.map((item, i) => {
    const isStreaming = isActive && i === items.length - 1;
    if (isExploringGroup(item)) {
      return (
        <AgentExploringGroup
          key={`explore-${item.parts[0]?.toolCallId ?? i}`}
          parts={item.parts}
          chatStatus={chatStatus}
          isStreaming={isStreaming}
        />
      );
    }
    if (isTaskGroup(item)) {
      return (
        <AgentTaskToolsGroup
          key={`tasks-${item.parts[0]?.toolCallId ?? i}`}
          parts={item.parts}
          chatStatus={chatStatus}
          isStreaming={isStreaming}
          subChatId={subChatId}
        />
      );
    }
    const index = indexOf.get(item) ?? i;
    return <Fragment key={`part-${index}`}>{renderPart(item, index)}</Fragment>;
  });
}

/** How many of a run's steps failed. A background command's own call succeeds as it launches, so
 * only main's agent record says it crashed later. */
function useFailedCount({
  entries,
  chatStatus,
  subChatId,
}: RunContext & Pick<RunProps, 'entries'>) {
  return useAtomValue(
    useMemo(
      () =>
        atom((get) => {
          const crashed = new Set(
            get(agentActivityAtomFamily(subChatId))?.flatMap(({ kind, status, toolCallId }) =>
              status === 'failed' && COMMAND_KINDS.has(kind) ? [toolCallId] : [],
            ),
          );
          return entries.filter(
            ({ part }) =>
              getToolStatus(part, chatStatus).isError ||
              (part.toolCallId && crashed.has(part.toolCallId)),
          ).length;
        }),
      [entries, chatStatus, subChatId],
    ),
  );
}

/** A row names its work in the agent's own words where its thoughts give them, else by its steps. */
function WorkLogRun({ running, isLive, leadIn, ...context }: WorkLogRunProps) {
  const renderBody = () => <WorkRunBody {...context} isActive={running !== undefined} />;
  const { entries } = context;
  const failedCount = useFailedCount(context);
  const isBotHome = useBotColour() !== null;
  const toolCallIds = useMemo(
    () => entries.flatMap(({ part }) => part.toolCallId ?? []),
    [entries],
  );
  const parts = entries.map(({ part }) => part);
  const named = [...leadIn, ...parts];
  const label = isLive
    ? liveRunLabel(named, isBotHome ? botStepLabel : liveStepLabel)
    : finishedRunLabel(named);
  if (isBotHome) return isLive ? <BotDoing>{label ?? 'Thinking'}</BotDoing> : null;
  return (
    <WorkRun
      label={label ?? summarizeWorkRun(parts)}
      isActive={isLive}
      failedCount={running ? 0 : failedCount}
      toolCallIds={toolCallIds}
      subChatId={context.subChatId}
      renderBody={renderBody}
    />
  );
}

/** An assistant message's steps as compact run rows, with its text and standalone cards between. */
export function WorkLog({ segments, isLive, ...context }: WorkLogProps) {
  const isPending = (part: MessagePart) => getToolStatus(part, context.chatStatus).isPending;
  const leadIns = runLeadIns(segments);
  return segments.map((segment, i) => {
    if (segment.kind === 'part') {
      return (
        <Fragment key={`part-${segment.index}`}>
          {context.renderPart(segment.part, segment.index)}
        </Fragment>
      );
    }
    const running = isLive ? newestPending(segment.entries, isPending) : undefined;
    return (
      <WorkLogRun
        key={segment.key}
        entries={segment.entries}
        running={running}
        isLive={isLive && (running !== undefined || i === segments.length - 1)}
        leadIn={leadIns[i]}
        {...context}
      />
    );
  });
}
