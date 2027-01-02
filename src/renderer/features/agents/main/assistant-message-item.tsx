/* eslint-disable max-lines, max-lines-per-function */

import { useAtomValue } from 'jotai';
import { selectAtom } from 'jotai/utils';
import { Fragment, memo, useCallback, useMemo } from 'react';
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
import { useBotColour } from '../../../lib/bot/bot-chat';
import { useCollapseBoundary } from '../../../lib/agent-chat/collapse/use-collapse-boundary';
import { buildNestedToolsMap } from '../../../../shared/lib/assistant-parts/nested-tools';
import type { AgentActivity } from '../../../../shared/types/wake-hold/agent-activity';
import { isLiveStatus } from '../../../lib/agent-chat/agents/agents-atoms';
import { useRevealedMessage } from '../../../lib/agent-chat/agents/reveal-card';
import {
  agentActivityAtomFamily,
  heldSubChatsAtom,
} from '../../../lib/stores/active-transport-registry';
import { segmentWorkLog } from '../../../lib/agent-chat/work-log/segment-work-log';
import { useStableStreaming } from '../../../lib/agent-chat/work-log/use-stable-streaming';
import * as FlowPatch from '../../../lib/flows/flow-change-tool';
import { chatMarkdownModeAtom, showMessageJsonAtom } from '../atoms';
import { BotReply } from '../bot-chat/BotReply';
import { ChatArtifactCard } from '../ChatArtifactCard';
import { TurnPictures } from '../ChatArtifactCard/TurnPictures';
import { HtmlArtifactCard } from '../HtmlArtifactCard';
import { LinkedChats } from '../LinkedChats';
import { cn } from '../../../lib/utils';
import { useReading } from '../../../lib/voice/read-aloud';
import { changedFilesLabel } from '../../../../shared/lib/elapsed-time/format-elapsed-time';
import { changedPaths } from '../hooks/changed-file-filter';
import { FileLinkScope } from '../mentions/FileLinkBadge';
import { PeerMessageQuote } from '../PeerMessageQuote';
import { SubAgentCard } from '../SubAgentCard';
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
import { subAgentOfStep } from '../ui/ask-agent-tool';
import { ExplainButton } from '../ui/ExplainPanel/ExplainButton';
import { ReadAloudButton } from '../ui/ReadAloudPlayer/ReadAloudButton';
import {
  CopyButton,
  getMessageTextContent,
  MarkdownToggleButton,
} from '../ui/message-action-buttons';
import { MessageJsonDisplay } from '../ui/message-json-display';
import { SteeredMessage } from '../ui/SteeredMessage';
import { WorkedLabel } from '../ui/WorkedLabel';
import { WorkLog } from '../ui/WorkLog';
import { CollapsibleSteps } from '../CollapsibleSteps';
import { getAnswerText } from './active-chat/utils';
import { toAgentPlanToolPartFromFrinkPlan } from './assistant-message-item-plan-part';
import { MemoizedTextPart } from './memoized-text-part';

/** A running subagent keeps its card in plain sight. A command folds like any step, however long it
 * runs: the status line names it and opens its card. */
function staysACard({ kind, status }: AgentActivity): boolean {
  return kind === 'agent' && isLiveStatus(status);
}

/** The tool calls among `ids` whose card stays out of the folded steps, by main's agent record. */
function shownCallIds(agents: readonly AgentActivity[] | null, ids: readonly string[]): string[] {
  const shown = new Set(agents?.flatMap((entry) => (staysACard(entry) ? [entry.toolCallId] : [])));
  return ids.filter((id) => shown.has(id));
}

function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i]);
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
  /** Empty in a view of another agent's own messages, which have no chat to explain them in. */
  chatId: string;
  /** Whose todo list a TodoWrite card syncs with; another agent's view keeps its own. */
  todoScopeId?: string;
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
  subAgentOfStep(part) !== null ||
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

const OLDER_ROW_CLASS =
  '-mb-4 opacity-0 transition-opacity duration-150 group-hover/message:opacity-100 focus-within:opacity-100 has-[[data-state=open]]:opacity-100 [@media(hover:none)]:opacity-100';

/** Copy / read aloud / usage row for assistant messages. */
const AssistantMessageFooterRow = memo(function AssistantMessageFooterRow({
  message,
  chatId,
  subChatId,
  isStreaming,
  isNewest,
  isMobile,
}: {
  message: Message;
  chatId: string;
  subChatId: string;
  isStreaming: boolean;
  /** The chat's newest reply keeps its row in sight; older ones show theirs when reached for. */
  isNewest: boolean;
  isMobile: boolean;
}) {
  const msgMetadata = message?.metadata as AgentMessageMetadata;
  const text = getMessageTextContent(message);
  const answer = getAnswerText(message);
  // One toggle governs every text part of the message (getMessageTextContent joins them).
  const { renderMarkdown, showToggle, toggle } = useChatMarkdownToggle('assistant', text);
  const isReading = useReading(message.id) !== null;
  if (useBotColour() !== null) {
    if (!text) return null;
    return (
      <div className="flex h-6 items-center gap-0.5 px-2 opacity-0 transition-opacity group-hover/message:opacity-100 focus-within:opacity-100">
        <CopyButton text={text} isMobile={isMobile} />
        <ReadAloudButton messageId={message.id} subChatId={subChatId} text={answer} />
      </div>
    );
  }
  return (
    <div
      className={cn(
        'flex justify-between items-center h-6 px-2 mt-1',
        !isNewest && !isReading && OLDER_ROW_CLASS,
      )}
    >
      <div className="flex items-center gap-0.5">
        {text && (
          <>
            <CopyButton text={text} isMobile={isMobile} />
            <ReadAloudButton messageId={message.id} subChatId={subChatId} text={answer} />
          </>
        )}
        {chatId && <ExplainButton chatId={chatId} subChatId={subChatId} />}
        {showToggle && <MarkdownToggleButton rendered={renderMarkdown} onToggle={toggle} />}
      </div>
      <AgentMessageUsage metadata={msgMetadata} isStreaming={isStreaming} isMobile={isMobile} />
    </div>
  );
});

/** The card of a step that asked a sub-agent or changed a Flow; null for any other step. */
function renderFrinkCard(
  part: MessagePart,
  key: number,
  { chatId, chatStatus }: { chatId: string; chatStatus: string },
) {
  const subAgent = subAgentOfStep(part);
  if (subAgent) return <SubAgentCard key={key} link={subAgent} chatId={chatId} />;
  if (!FlowPatch.isFlowPatchToolType(part.type)) return null;
  return <AgentFlowTool key={key} part={part} chatStatus={chatStatus} />;
}

export const AssistantMessageItem = memo(function AssistantMessageItem({
  message,
  isLastMessage,
  isLastAssistantMessage,
  isStreaming,
  status,
  isMobile,
  chatId,
  subChatId,
  todoScopeId = subChatId,
}: AssistantMessageItemProps) {
  const isBotHome = useBotColour() !== null;
  const root = useRevealedMessage<HTMLDivElement>(message.id, subChatId);
  const messageParts = message?.parts || [];
  const { interruptedBy, peerMessage } = (message?.metadata ?? {}) as AgentMessageMetadata;

  // One atom subscription per message (not per text part) — resolve the markdown
  // render mode for assistant bubbles (default rendered) and thread it down.
  const markdownMode = useAtomValue(chatMarkdownModeAtom);
  const renderMarkdown = resolveRenderMarkdown(markdownMode, 'assistant');
  // Wake bursts stream into the arming turn's message, so a held chat's wait belongs to its last one.
  const continuing = useAtomValue(heldSubChatsAtom).has(subChatId) && isLastMessage;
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

  // Running subagents stay cards after the turn's stream ends; once finished they fold into the run
  // like any step.
  const callIds = useMemo(
    () =>
      messagePartsForRender.flatMap(({ type, toolCallId }) =>
        type.startsWith('tool-') && toolCallId && !nestedToolIds.has(toolCallId)
          ? [toolCallId]
          : [],
      ),
    [messagePartsForRender, nestedToolIds],
  );
  // Selected per message, so work starting or finishing re-renders only the message holding it.
  const shownIds = useAtomValue(
    useMemo(
      () =>
        selectAtom(
          agentActivityAtomFamily(subChatId),
          (agents) => shownCallIds(agents, callIds),
          sameIds,
        ),
      [subChatId, callIds],
    ),
  );
  const isAlwaysShown = useCallback(
    (part: MessagePart) =>
      isHoistedFromCollapse(part) ||
      shownIds.includes(part.toolCallId ?? '') ||
      (isSubagentTaskPart(part) && isLiveMessage && getToolStatus(part, status).isPending),
    [shownIds, isLiveMessage, status],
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
  const changed = useMemo(
    () => changedFilesLabel(changedPaths(messagePartsForRender)),
    [messagePartsForRender],
  );
  const foldedCallIds = useMemo(
    () => collapsedStepEntries.flatMap(({ part }) => part.toolCallId ?? []),
    [collapsedStepEntries],
  );

  const finalSegments = useMemo(() => {
    const start = shouldCollapse ? collapseBeforeIndex : 0;
    const entries = messagePartsForRender
      .slice(start)
      .map((part, i) => ({ part, index: start + i }));
    return segmentWorkLog(entries, nestedToolIds, isAlwaysShown);
  }, [messagePartsForRender, shouldCollapse, collapseBeforeIndex, nestedToolIds, isAlwaysShown]);

  const hasTextOrPlan = useMemo(
    () =>
      messagePartsForRender.some(
        ({ type, text }) => (type === 'text' && text?.trim()) || isFrinkPlanMessagePartType(type),
      ),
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
          <BotReply key={idx}>
            <MemoizedTextPart
              text={part.text}
              messageId={message.id}
              partIndex={idx}
              isFinalText={isFinalText}
              isStreaming={isTextStreaming}
              renderMarkdown={renderMarkdown}
            />
          </BotReply>
        );
      }

      if (part.type === 'tool-Steer')
        return <SteeredMessage key={idx} part={part} useReadImage={useReadImageFile} />;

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
          <AgentTodoTool key={idx} part={todoPart} chatStatus={status} subChatId={todoScopeId} />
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

      const frinkCard = renderFrinkCard(part, idx, { chatId, chatStatus: status });
      if (frinkCard) return frinkCard;

      const resolvedType = resolveRegistryKey(part.type);
      const mcpInfo = parseMcpToolType(part.type);
      const isGenericFlowPatch =
        mcpInfo !== null && FlowPatch.isGenericFlowPatchTool(part.type, resolvedType);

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
        return (
          <AgentGenericToolCall key={idx} part={part} subChatId={subChatId} chatStatus={status} />
        );
      }

      return null;
    },
    [
      nestedToolsMap,
      nestedToolIds,
      collapseBeforeIndex,
      status,
      isLastMessage,
      isLastAssistantMessage,
      isStreaming,
      chatId,
      subChatId,
      todoScopeId,
      message.id,
      renderMarkdown,
    ],
  );

  if (!message) return null;
  const turnPictures = hoistedCollapsedEntries.flatMap(({ part }) =>
    isChatArtifactPart(part) ? [part.data] : [],
  );
  const workLogContext = { chatStatus: status, subChatId, nestedToolIds, renderPart };

  return (
    <FileLinkScope isStreaming={isStreaming && isLastMessage}>
      <div
        ref={root}
        data-assistant-message-id={message.id}
        className={cn('group/message flow-root w-full', isBotHome ? 'mb-1' : 'mb-4')}
      >
        {peerMessage && <PeerMessageQuote message={peerMessage} />}
        <LinkedChats
          text={getMessageTextContent(message)}
          isNewest={isLastMessage}
          isStreaming={isStreaming && isLastMessage}
        >
          {shouldCollapse && visibleStepsCount > 0 && !isBotHome && (
            <CollapsibleSteps
              label={
                <WorkedLabel
                  durationMs={message.metadata?.durationMs}
                  startedAt={message.metadata?.startedAt}
                  continuing={continuing}
                  changed={changed}
                />
              }
              toolCallIds={foldedCallIds}
              subChatId={subChatId}
            >
              <WorkLog segments={collapsedSegments} isLive={false} {...workLogContext} />
            </CollapsibleSteps>
          )}

          {/* Durable artifacts remain visible after the turn's generic execution steps collapse. */}
          {hoistedCollapsedEntries.map(({ index, part }) =>
            isChatArtifactPart(part) ? null : (
              <Fragment key={`hoisted-artifact-${message.id}-${index}`}>
                {renderPart(part, index)}
              </Fragment>
            ),
          )}
          {turnPictures.length > 0 && (
            <TurnPictures pictures={turnPictures} useReadImage={useReadImageFile} />
          )}

          <WorkLog segments={finalSegments} isLive={isLiveMessage} {...workLogContext} />
        </LinkedChats>

        {/* Survives the reload that caused it — the matching error IPC does not. */}
        {interruptedBy && <AgentTurnInterrupted reason={interruptedBy} />}

        {/* One action row per TURN: isLastAssistantMessage is per-group, not chat-wide. It takes the
            place of the "Working for" line in the same moment, or the chat would jump up and back. */}
        {hasTextOrPlan && isLastAssistantMessage && !isLiveMessage && (
          <AssistantMessageFooterRow
            message={message}
            chatId={chatId}
            subChatId={subChatId}
            isStreaming={isStreaming}
            isNewest={isLastMessage}
            isMobile={isMobile}
          />
        )}

        {import.meta.env.DEV && <AssistantMessageJsonDebug message={message} />}
      </div>
    </FileLinkScope>
  );
});
