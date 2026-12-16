import { Server, Wrench } from 'lucide-react';
import { type ComponentType, Fragment, type ReactNode } from 'react';
import {
  type IndexedPart,
  newestPending,
  type WorkLogSegment,
} from '../../../../lib/agent-chat/work-log/segment-work-log';
import { summarizeWorkRun } from '../../../../lib/agent-chat/work-log/summarize-work-run';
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

/** `running` is the run's newest unfinished step while the message streams; a run without one is done. */
type WorkLogRunProps = Omit<RunProps, 'isActive'> & { running: MessagePart | undefined };

function registryEntry(part: MessagePart) {
  const key = resolveRegistryKey(part.type);
  return key in AgentToolRegistry ? AgentToolRegistry[key] : undefined;
}

function stepIcon(part: MessagePart | undefined): ComponentType<{ className?: string }> {
  const meta = part && registryEntry(part);
  if (meta) return meta.icon;
  return part && parseMcpToolType(part.type) ? Server : Wrench;
}

/** File tools' card titles name only the file; the live line also needs the verb. */
const LIVE_FILE_VERBS = new Map([
  ['tool-Edit', 'Editing'],
  ['tool-NotebookEdit', 'Editing'],
  ['tool-Write', 'Writing'],
]);

/** The step in flight, named by the registry its card reads, whose pending titles are present tense. */
function liveStepLabel(part: MessagePart): string {
  const verb = LIVE_FILE_VERBS.get(part.type);
  const file = part.input?.file_path ?? part.input?.notebook_path;
  if (verb && file) return `${verb} ${String(file).split('/').pop()}`;
  const meta = registryEntry(part);
  if (meta) return [meta.title(part), meta.subtitle?.(part)].filter(Boolean).join(' ');
  const mcp = parseMcpToolType(part.type);
  if (mcp) return `${mcp.serverName} · ${mcp.displayName}`;
  return humanizeToolName(part.toolName ?? part.type.replace('tool-', ''));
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

function WorkLogRun({ running, ...context }: WorkLogRunProps) {
  const renderBody = () => <WorkRunBody {...context} isActive={running !== undefined} />;
  // Live, the row names only the step in flight, so a chunk streaming into it never re-reads the run.
  if (running) {
    const label = liveStepLabel(running);
    return (
      <WorkRun
        icon={stepIcon(running)}
        label={label}
        isActive
        failedCount={0}
        renderBody={renderBody}
      />
    );
  }
  const parts = context.entries.map(({ part }) => part);
  const summary = summarizeWorkRun(parts);
  return (
    <WorkRun
      icon={stepIcon(summary.lead)}
      label={summary.label}
      isActive={false}
      failedCount={parts.filter((part) => getToolStatus(part, context.chatStatus).isError).length}
      renderBody={renderBody}
    />
  );
}

/** An assistant message's steps as compact run rows, with its text and standalone cards between. */
export function WorkLog({ segments, isLive, ...context }: WorkLogProps) {
  const isPending = (part: MessagePart) => getToolStatus(part, context.chatStatus).isPending;
  return segments.map((segment) =>
    segment.kind === 'part' ? (
      <Fragment key={`part-${segment.index}`}>
        {context.renderPart(segment.part, segment.index)}
      </Fragment>
    ) : (
      <WorkLogRun
        key={segment.key}
        entries={segment.entries}
        running={isLive ? newestPending(segment.entries, isPending) : undefined}
        {...context}
      />
    ),
  );
}
