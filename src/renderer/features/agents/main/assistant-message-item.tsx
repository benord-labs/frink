/* eslint-disable max-lines, max-lines-per-function */

import { Button } from '@benord-labs/frink-primitives';
import { useAtomValue } from 'jotai';
import { selectAtom } from 'jotai/utils';
import { ListTree } from 'lucide-react';
import { ExpandIcon } from '../../../components/ui/expand-icon';
import { Fragment, memo, useCallback, useMemo, useState } from 'react';
import { isHtmlArtifactPart } from '../../../../shared/lib/artifacts/html-artifact';
import {
  type CanonicalPlanPartLike,
  extractCanonicalPlanTextForFilter,
  filterCanonicalPlanParts,
} from '../../../../shared/plan-parts-filter';
import { isChatArtifactPart } from '../../../../shared/types/chat-artifacts';
import { isFrinkPlanMessagePartType } from '../../../../shared/types/plan';
import {
  resolveRenderMarkdown,
  useChatMarkdownToggle,
} from '../../../hooks/use-chat-markdown-toggle';
import { useReadImageFile } from '../../../lib/code-editor/files/use-read-image-file';
import { useCollapseBoundary } from '../../../lib/agent-chat/collapse/use-collapse-boundary';
import type { AgentActivity } from '../../../../shared/types/wake-hold/agent-activity';
import { isLiveStatus } from '../../../lib/agent-chat/agents/agents-atoms';
import { agentActivityAtomFamily } from '../../../lib/stores/active-transport-registry';
import { formatWorkedLabel } from '../../../lib/agent-chat/elapsed-time/format-elapsed-time';
import { segmentWorkLog } from '../../../lib/agent-chat/work-log/segment-work-log';
import { useStableStreaming } from '../../../lib/agent-chat/work-log/use-stable-streaming';
import * as FlowPatch from '../../../lib/flows/flow-change-tool';
import { chatMarkdownModeAtom, showMessageJsonAtom } from '../atoms';
import { ChatArtifactCard } from '../ChatArtifactCard';
import { HtmlArtifactCard } from '../HtmlArtifactCard';
import { FileLinkScope } from '../mentions/FileLinkBadge';
import { PeerMessageQuote } from '../PeerMessageQuote';
import type { Message, MessagePart } from '../stores/message-store';
import { AgentFlowRunTool } from '../ui/AgentFlowRunTool';
import { AgentFlowTool } from '../ui/AgentFlowTool';
import { AgentGenericToolCall } from '../ui/AgentGenericToolCall';
import { AgentImageGenerationTool } from '../ui/AgentImageGenerationTool';
import { AgentAskUserQuestionTool } from '../ui/agent-ask-user-question-tool';
import { AgentBashTool } from '../ui/agent-bash-tool';
import { AgentEditTool } from '../ui/agent-edit-tool';
import { AgentMcpToolCall } from '../ui/agent-mcp-tool-call';
import { type AgentMessageMetadata, AgentMessageUsage } from '../ui/agent-message-usage';
import { AgentPlanTool } from '../ui/agent-plan-tool';
import { AgentTaskTool } from '../ui/agent-task-tool';
import { AgentThinkingTool, type ThinkingToolPart } from '../ui/agent-thinking-tool';
import { AgentTodoTool } from '../ui/agent-todo-tool';
import { AgentToolCall } from '../ui/agent-tool-call';
import { AgentTurnInterrupted } from '../ui/agent-tool-interrupted';
import {
  AgentToolRegistry,
  getToolStatus,
  isSubagentTaskPart,
  parseMcpToolType,
  resolveRegistryKey,
} from '../ui/agent-tool-registry';
import { AgentWebFetchTool } from '../ui/agent-web-fetch-tool';
import { AgentWebSearchCollapsible } from '../ui/agent-web-search-collapsible';
import {
  CopyButton,
  getMessageTextContent,
  MarkdownToggleButton,
} from '../ui/message-action-buttons';
import { MessageJsonDisplay } from '../ui/message-json-display';
import { WorkLog } from '../ui/WorkLog';
import { buildNestedToolsMap } from './active-chat/utils';
import { toAgentPlanToolPartFromFrinkPlan } from './assistant-message-item-plan-part';
import { MemoizedTextPart } from './memoized-text-part';

/** Whether the agent this tool call started is still running, by main's agent record. */
function isRunningAgentCall(agents: readonly AgentActivity[] | null, toolCallId: string): boolean {
  const entry = agents?.find((agent) => agent.toolCallId === toolCallId);
  return entry !== undefined && isLiveStatus(entry.status);
}

function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}

/** A settled turn's steps folded behind one "Worked for …" bar. */
function CollapsibleSteps({ label, children }: { label: string; children: React.ReactNode }) {
  const [isExpanded, setIsExpanded] = useState(false);
  return (
    <div className="mb-2" data-collapsible-steps="true">
      <Button
        variant="ghost"
        size="auto"
        className="w-full justify-start text-left font-normal flex justify-between rounded-md py-0.5 px-2 focus:outline-hidden focus:ring-2 focus:ring-ring focus:ring-offset-2"
        onClick={() => setIsExpanded((prev) => !prev)}
        aria-expanded={isExpanded}
      >
        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <ListTree className="w-3.5 h-3.5 shrink-0" />
          <span className="font-medium whitespace-nowrap">{label}</span>
        </div>
        <span className="p-1 rounded-md" aria-hidden="true">
          <ExpandIcon expanded={isExpanded} />
        </span>
      </Button>
      {isExpanded && <div className="mt-1 space-y-1.5">{children}</div>}
    </div>
  );
}

// Assistant message item — plain memo: the message store writes a new object on every change.

type AssistantMessageItemProps = {
  message: Message;
  isLastMessage: boolean;
  isLastAssistantMessage: boolean;
  isStreaming: boolean;
  status: string;
  isMobile: boolean;
  subChatId: string;
  /** Unused — kept for plumbing parity with messages-list/isolated-message-group. */
  chatId: string;
};

const FLOWS_RUN_TOOL = 'tool-frink_flows_run';

/** Cards the user must see or act on: never folded into a run, never hidden by the collapse. */
const isHoistedFromCollapse = (part: MessagePart): boolean =>
  isFrinkPlanMessagePartType(part.type) ||
  isHtmlArtifactPart(part) ||
  part.type === 'tool-AskUserQuestion' ||
  part.type === 'tool-ImageGeneration' ||
  part.type === 'tool-Steer' ||
  resolveRegistryKey(part.type) === FLOWS_RUN_TOOL ||
  FlowPatch.isRootFlowPatchToolPart(part) ||
  isChatArtifactPart(part);

/**
 * Dev-only: isolates showMessageJson subscription from the main message body.
 * The toggle atom is global — all mounted assistant rows subscribe; intended for local debugging, not per-pane UX.
 */
const AssistantMessageJsonDebug = memo(function AssistantMessageJsonDebug({
  message,
}: {
  message: Message;
}) {
  const showMessageJson = useAtomValue(showMessageJsonAtom);
  if (!showMessageJson) return null;
  return (
    <div className="px-2 mt-2">
      <MessageJsonDisplay message={message} label="Assistant" />
    </div>
  );
});

/** Copy / usage row for assistant messages. */
const AssistantMessageFooterRow = memo(function AssistantMessageFooterRow({
  message,
  isStreaming,
  isMobile,
}: {
  message: Message;
  isStreaming: boolean;
  isMobile: boolean;
}) {
  const msgMetadata = message?.metadata as AgentMessageMetadata;
  const text = getMessageTextContent(message);
  // One toggle governs every text part of the message (getMessageTextContent joins them).
  const { renderMarkdown, showToggle, toggle } = useChatMarkdownToggle('assistant', text);
  return (
    <div className="flex justify-between items-center h-6 px-2 mt-1">
      <div className="flex items-center gap-0.5">
        <CopyButton text={text} isMobile={isMobile} />
        {showToggle && <MarkdownToggleButton rendered={renderMarkdown} onToggle={toggle} />}
      </div>
      <AgentMessageUsage metadata={msgMetadata} isStreaming={isStreaming} isMobile={isMobile} />
    </div>
  );
});

export const AssistantMessageItem = memo(function AssistantMessageItem({
  message,
  isLastMessage,
  isLastAssistantMessage,
  isStreaming,
  status,
  isMobile,
  subChatId,
}: AssistantMessageItemProps) {
  const messageParts = message?.parts || [];
  const { interruptedBy, peerMessage } = (message?.metadata ?? {}) as AgentMessageMetadata;

  // One atom subscription per message (not per text part) — resolve the markdown
  // render mode for assistant bubbles (default rendered) and thread it down.
  const markdownMode = useAtomValue(chatMarkdownModeAtom);
  const renderMarkdown = resolveRenderMarkdown(markdownMode, 'assistant');
  /** Dedupe duplicate plan markdown in message parts when a frink-plan card already carries the same planText (matches executor `buildFinalPartsForPersist`). */
  const messagePartsForRender = useMemo(() => {
    const hasFrink = messageParts.some((p) => isFrinkPlanMessagePartType(p.type));
    if (!hasFrink) return messageParts;
    const partsLike = messageParts as CanonicalPlanPartLike[];
    const planText = extractCanonicalPlanTextForFilter(partsLike);
    const filtered = filterCanonicalPlanParts(partsLike, planText ?? undefined) as MessagePart[];
    return filtered;
  }, [messageParts]);

  // Steps collapse only once the turn is really over, not during a brief streaming gap.
  const stableIsStreaming = useStableStreaming(isStreaming);
  const isLiveMessage = isLastMessage && stableIsStreaming;

  const { nestedToolsMap, nestedToolIds } = useMemo(
    () => buildNestedToolsMap(messagePartsForRender),
    [messagePartsForRender],
  );

  // A running subagent stays a card, even after the turn's own stream ended: parallel work belongs
  // in plain sight. Once it finishes it folds into its run like any other step.
  const subagentIds = useMemo(
    () => messagePartsForRender.filter(isSubagentTaskPart).map((part) => part.toolCallId ?? ''),
    [messagePartsForRender],
  );
  // Selected per message, so a subagent starting or finishing re-renders only the message holding it.
  const runningSubagentIds = useAtomValue(
    useMemo(
      () =>
        selectAtom(
          agentActivityAtomFamily(subChatId),
          (agents) => subagentIds.filter((id) => isRunningAgentCall(agents, id)),
          sameIds,
        ),
      [subChatId, subagentIds],
    ),
  );
  const isAlwaysShown = useCallback(
    (part: MessagePart) =>
      isHoistedFromCollapse(part) ||
      (isSubagentTaskPart(part) &&
        (runningSubagentIds.includes(part.toolCallId ?? '') ||
          (isLiveMessage && getToolStatus(part, status).isPending))),
    [runningSubagentIds, isLiveMessage, status],
  );

  const {
    shouldCollapse,
    collapseBeforeIndex,
    hoistedEntries: hoistedCollapsedEntries,
    collapsedStepEntries,
  } = useCollapseBoundary({
    messageId: message?.id,
    parts: messagePartsForRender,
    stableIsStreaming,
    isLastMessage,
    isHoisted: isAlwaysShown,
  });

  const collapsedSegments = useMemo(
    () => segmentWorkLog(collapsedStepEntries, nestedToolIds, isAlwaysShown),
    [collapsedStepEntries, nestedToolIds, isAlwaysShown],
  );
  const visibleStepsCount = collapsedSegments.length;

  const finalSegments = useMemo(() => {
    const start = shouldCollapse ? collapseBeforeIndex : 0;
    const entries = messagePartsForRender
      .slice(start)
      .map((part, i) => ({ part, index: start + i }));
    return segmentWorkLog(entries, nestedToolIds, isAlwaysShown);
  }, [messagePartsForRender, shouldCollapse, collapseBeforeIndex, nestedToolIds, isAlwaysShown]);

  const hasTextContent = useMemo(
    () => messagePartsForRender.some((p: MessagePart) => p.type === 'text' && p.text?.trim()),
    [messagePartsForRender],
  );

  const renderPart = useCallback(
    (part: MessagePart, idx: number) => {
      // A subagent's own steps render inside its card, never on their own.
      if (part.toolCallId && nestedToolIds.has(part.toolCallId)) return null;
      if (isHtmlArtifactPart(part)) {
        return <HtmlArtifactCard key={idx} artifact={part.data} />;
      }
      if (isChatArtifactPart(part)) {
        return <ChatArtifactCard key={idx} artifact={part.data} useReadImage={useReadImageFile} />;
      }

      if (part.type === 'text') {
        if (!part.text?.trim()) return null;
        // One response per turn: every wake burst ends in text, but only the last is the answer.
        const isFinalText = isLastAssistantMessage && idx === collapseBeforeIndex;
        const isTextStreaming = isLastMessage && isStreaming;
        return (
          <MemoizedTextPart
            key={idx}
            text={part.text}
            messageId={message.id}
            partIndex={idx}
            isFinalText={isFinalText}
            visibleStepsCount={visibleStepsCount}
            isStreaming={isTextStreaming}
            renderMarkdown={renderMarkdown}
          />
        );
      }

      if (isSubagentTaskPart(part)) {
        const nestedTools = part.toolCallId ? nestedToolsMap.get(part.toolCallId) || [] : [];
        return (
          <AgentTaskTool
            key={idx}
            part={part}
            nestedTools={nestedTools}
            chatStatus={status}
            subChatId={subChatId}
            isLastAssistantMessage={isLastAssistantMessage}
          />
        );
      }

      if (part.type === 'tool-Bash')
        return (
          <AgentBashTool
            key={idx}
            part={part}
            subChatId={subChatId}
            messageId={message.id}
            partIndex={idx}
            chatStatus={status}
          />
        );
      if (part.type === 'tool-Thinking') {
        const thinkingPart: ThinkingToolPart = {
          type: part.type,
          state: part.state,
          toolCallId: typeof part.toolCallId === 'string' ? part.toolCallId : undefined,
          input:
            part.input && typeof part.input === 'object' && 'text' in part.input
              ? { text: typeof part.input.text === 'string' ? part.input.text : undefined }
              : undefined,
          output:
            part.output && typeof part.output === 'object' && 'completed' in part.output
              ? {
                  completed:
                    typeof part.output.completed === 'boolean' ? part.output.completed : undefined,
                }
              : undefined,
        };
        return <AgentThinkingTool key={idx} part={thinkingPart} chatStatus={status} />;
      }

      if (part.type === 'tool-Edit' || part.type === 'tool-Write')
        return (
          <AgentEditTool
            key={idx}
            part={part}
            messageId={message.id}
            partIndex={idx}
            chatStatus={status}
          />
        );
      if (part.type === 'tool-WebSearch')
        return <AgentWebSearchCollapsible key={idx} part={part} chatStatus={status} />;
      if (part.type === 'tool-WebFetch')
        return <AgentWebFetchTool key={idx} part={part} chatStatus={status} />;
      if (part.type === 'tool-ImageGeneration')
        return (
          <AgentImageGenerationTool
            key={idx}
            part={part}
            chatStatus={status}
            useReadImage={useReadImageFile}
          />
        );
      // Canonical frink-plan: render as structured plan card with todos.
      if (isFrinkPlanMessagePartType(part.type)) {
        const adaptedPart = toAgentPlanToolPartFromFrinkPlan(part);
        if (!adaptedPart) return null;
        return (
          <AgentPlanTool
            key={idx}
            part={adaptedPart}
            chatStatus={status}
            subChatId={subChatId}
            isStreaming={isStreaming}
          />
        );
      }

      if (part.type === 'tool-TodoWrite') {
        // Ensure part matches TodoTool type requirements
        if (!part.toolCallId) return null;
        const todoPart = {
          type: part.type,
          toolCallId: part.toolCallId,
          state: part.state,
          input:
            part.input && typeof part.input === 'object' && 'todos' in part.input
              ? (part.input as {
                  todos?: Array<{
                    content: string;
                    status: 'pending' | 'in_progress' | 'completed';
                    activeForm?: string;
                  }>;
                })
              : undefined,
          output:
            part.output &&
            typeof part.output === 'object' &&
            ('oldTodos' in part.output || 'newTodos' in part.output)
              ? (part.output as {
                  oldTodos?: Array<{
                    content: string;
                    status: 'pending' | 'in_progress' | 'completed';
                    activeForm?: string;
                  }>;
                  newTodos?: Array<{
                    content: string;
                    status: 'pending' | 'in_progress' | 'completed';
                    activeForm?: string;
                  }>;
                })
              : undefined,
        };
        return (
          <AgentTodoTool key={idx} part={todoPart} chatStatus={status} subChatId={subChatId} />
        );
      }

      if (part.type === 'tool-AskUserQuestion') {
        const { isPending, isError } = getToolStatus(part, status);
        // Type narrow input to match expected shape
        const input =
          part.input && typeof part.input === 'object' && 'questions' in part.input
            ? (part.input as {
                questions?: Array<{
                  question: string;
                  header: string;
                  options: Array<{ label: string; description: string }>;
                  multiSelect: boolean;
                }>;
              })
            : { questions: undefined };
        // A LIVE part carries only `output` (the SDK's own field); persistence mirrors it into
        // `result` as well. Reading `result` alone left an answered question rendering "Waiting for
        // response..." for the rest of the turn, and correct only after a reload.
        const answered = part.output ?? part.result;
        const result =
          answered &&
          typeof answered === 'object' &&
          ('questions' in answered || 'answers' in answered)
            ? (answered as { questions?: unknown; answers?: Record<string, string> })
            : typeof answered === 'string'
              ? answered
              : undefined;
        return (
          <AgentAskUserQuestionTool
            key={idx}
            input={input}
            result={result}
            errorText={part.errorText || (typeof part.error === 'string' ? part.error : undefined)}
            state={isPending ? 'call' : 'result'}
            isError={isError}
            isStreaming={isStreaming && isLastMessage}
            toolCallId={part.toolCallId}
          />
        );
      }

      const resolvedType = resolveRegistryKey(part.type);
      const mcpInfo = parseMcpToolType(part.type);
      const isGenericFlowPatch =
        mcpInfo !== null && FlowPatch.isGenericFlowPatchTool(part.type, resolvedType);

      if (FlowPatch.isFlowPatchToolType(part.type)) {
        return <AgentFlowTool key={idx} part={part} chatStatus={status} />;
      }

      if (resolvedType === FLOWS_RUN_TOOL) {
        return <AgentFlowRunTool key={idx} part={part} chatStatus={status} />;
      }

      if (resolvedType in AgentToolRegistry && !isGenericFlowPatch) {
        const meta = AgentToolRegistry[resolvedType];
        const { isPending, isError } = getToolStatus(part, status);
        return (
          <AgentToolCall
            key={idx}
            icon={meta.icon}
            title={meta.title(part)}
            subtitle={meta.subtitle?.(part)}
            isPending={isPending}
            isError={isError}
          />
        );
      }

      // MCP tool calls (pattern: tool-mcp__<server>__<tool>). Pass raw part.type,
      // not resolvedType — resolveRegistryKey strips the MCP prefix for registry
      // lookup, which would defeat parseMcpToolType.
      if (mcpInfo) {
        return <AgentMcpToolCall key={idx} part={part} mcpInfo={mcpInfo} chatStatus={status} />;
      }

      if (part.type?.startsWith('tool-')) {
        return <AgentGenericToolCall key={idx} part={part} chatStatus={status} />;
      }

      return null;
    },
    [
      nestedToolsMap,
      nestedToolIds,
      collapseBeforeIndex,
      visibleStepsCount,
      status,
      isLastMessage,
      isLastAssistantMessage,
      isStreaming,
      subChatId,
      message.id,
      renderMarkdown,
    ],
  );

  if (!message) return null;
  const workLogContext = { chatStatus: status, subChatId, nestedToolIds, renderPart };

  return (
    <FileLinkScope isStreaming={isStreaming && isLastMessage}>
      <div data-assistant-message-id={message.id} className="group/message w-full mb-4">
        {peerMessage && <PeerMessageQuote message={peerMessage} />}
        <div className="flex flex-col gap-1.5">
          {shouldCollapse && visibleStepsCount > 0 && (
            <CollapsibleSteps label={formatWorkedLabel(message.metadata?.durationMs)}>
              <WorkLog segments={collapsedSegments} isLive={false} {...workLogContext} />
            </CollapsibleSteps>
          )}

          {/* Durable artifacts remain visible after the turn's generic execution steps collapse. */}
          {hoistedCollapsedEntries.map(({ index, part }) => (
            <Fragment key={`hoisted-artifact-${message.id}-${index}`}>
              {renderPart(part, index)}
            </Fragment>
          ))}

          <WorkLog segments={finalSegments} isLive={isLiveMessage} {...workLogContext} />
        </div>

        {/* Survives the reload that caused it — the matching error IPC does not. */}
        {interruptedBy && <AgentTurnInterrupted reason={interruptedBy} />}

        {/* One action row per TURN: isLastAssistantMessage is per-group, not chat-wide. */}
        {hasTextContent && isLastAssistantMessage && (!isStreaming || !isLastMessage) && (
          <AssistantMessageFooterRow
            message={message}
            isStreaming={isStreaming}
            isMobile={isMobile}
          />
        )}

        {import.meta.env.DEV && <AssistantMessageJsonDebug message={message} />}
      </div>
    </FileLinkScope>
  );
});
