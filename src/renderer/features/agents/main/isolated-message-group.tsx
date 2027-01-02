/* eslint-disable max-lines, max-lines-per-function */

import { Button } from '@benord-labs/frink-primitives';
import { atom, useAtomValue } from 'jotai';
import { GitBranch, Play } from 'lucide-react';
import { memo, type ReactNode, useMemo, useRef } from 'react';
import { formatAttachmentSummaryLabel } from '@/lib/agent-chat/format-attachment-summary';
import { chatStopReason } from '@/lib/agent-chat/errors/chat-stop-reason';
import { useLimitWait } from '@/lib/agent-chat/limit-wait/use-limit-wait';
import { hasTurnOutput } from '../../../../shared/lib/turn-output';
import {
  type AnsweredQuestion,
  readAnsweredQuestions,
} from '../../../../shared/lib/agent-questions/answered-questions';
import { TRIGGER_BUBBLE_MARKER } from '../../../../shared/lib/trigger-bubble-marker';
import { coerceTriggerSummary, type TriggerSummary } from '../../../../shared/lib/trigger-summary';
import { isPlanApprovalTriggerText, PLAN_ACCEPTED_LABEL } from '../../../../shared/types/plan';
import { subAgentJobSchema, subAgentWakeSchema } from '../../../../shared/types/sub-agents';
import { useRevealedMessage } from '../../../lib/agent-chat/agents/reveal-card';
import { useBotColour } from '../../../lib/bot/bot-chat';
import { cn } from '../../../lib/utils';
import { pendingChatRetryAtomFamily, showMessageJsonAtom } from '../atoms';
import { BotTurnDay, BotTurnWork } from '../bot-chat/BotTimeline';
import { splitPagePictures } from '../lib/message-parts';
import { extractTextMentions, TextMentionBlocks } from '../mentions/render-file-mentions';
import { SubAgentWakeLine } from '../SubAgentWakeLine';
import {
  assistantIdsForSubChatMsgAtomFamily,
  chatHasGitContextAtomFamily,
  flowRunIncompleteAtomFamily,
  isFirstUserMessageForSubChatAtomFamily,
  isLastUserMessageForSubChatAtomFamily,
  isRollingBackAtom,
  isStreamingForSubChatAtomFamily,
  messageAtomFamily,
  ORPHAN_ANCHOR_PREFIX,
  rollbackHandlerAtom,
} from '../stores/message-store';
import { ContinueAfterUsageLimit, useIsLoginRemoved } from '../ui/account-indicator';
import { LimitCarryOnNote } from '../ui/LimitCarryOnNote';
import { LimitWaitLine } from '../ui/LimitWaitLine';
import type { IsolatedChatToolRegistry } from '../ui/agent-tool-registry';
import { MessageJsonDisplay } from '../ui/message-json-display';
import { RevertMenu } from '../ui/RevertMenu';
import { WorkingRow } from '../ui/WorkingRow';
import { RetryActionButton } from './active-chat/components/RetryActionButton';
import type { IsolatedChatSharedProps } from './active-chat/types';
import { USER_BUBBLE_CLASS } from './chat-composer-shell-classes';
import { MemoizedAssistantMessages } from './messages-list';

// ============================================================================
// ISOLATED MESSAGE GROUP (LAYER 4)
// ============================================================================
// Renders ONE user message and its associated assistant messages.
// Subscribes to Jotai atoms for:
// - The specific user message
// - Assistant message IDs for this group
// - Whether this is the last user message
// - Streaming status
//
// Only re-renders when:
// - User message content changes (rare)
// - New assistant message is added to this group
// - This becomes/stops being the last group
// - Streaming starts/stops (for the working row)
// ============================================================================

export type { IsolatedChatToolRegistry };

/**
 * Reference-compares every shared prop. Each layer's own memo comparator calls this and then
 * adds the props it declares itself.
 */
export function areIsolatedChatSharedPropsEqual(
  prev: IsolatedChatSharedProps,
  next: IsolatedChatSharedProps,
): boolean {
  return (
    prev.subChatId === next.subChatId &&
    prev.chatId === next.chatId &&
    prev.taskId === next.taskId &&
    prev.isMobile === next.isMobile &&
    prev.sandboxSetupStatus === next.sandboxSetupStatus &&
    prev.stickyTopClass === next.stickyTopClass &&
    prev.sandboxSetupError === next.sandboxSetupError &&
    prev.onRetrySetup === next.onRetrySetup &&
    prev.ToolCallComponent === next.ToolCallComponent &&
    prev.MessageGroupWrapper === next.MessageGroupWrapper &&
    prev.toolRegistry === next.toolRegistry &&
    prev.showChatRetryControl === next.showChatRetryControl &&
    prev.retryInFlight === next.retryInFlight &&
    prev.onRetryChat === next.onRetryChat &&
    prev.onCarryOnChat === next.onCarryOnChat &&
    prev.chatRetryTooltipText === next.chatRetryTooltipText
  );
}

type IsolatedMessageGroupProps = IsolatedChatSharedProps & {
  userMsgId: string;
  // biome-ignore lint/style/useNamingConvention: component type prop
  UserBubbleComponent: React.ComponentType<{
    messageId: string;
    textContent: string;
    answeredQuestions?: AnsweredQuestion[];
    triggerSummary?: TriggerSummary | null;
    imageParts: Array<{ type: string; data?: { url?: string; [key: string]: unknown } }>;
    skipTextMentionBlocks?: boolean;
    action?: ReactNode;
  }>;
};

/**
 * Why an interactive turn failed, and its one recovery button: Continue resumes the session, keeping the
 * partial output, when one exists and the turn produced output; otherwise Retry re-runs the turn.
 */
function ChatRetryAfterGroupRow({
  chatId,
  subChatId,
  assistantIds,
  retryInFlight,
  onRetryChat,
  onCarryOnChat,
  chatRetryTooltipText,
}: {
  chatId: string;
  subChatId: string;
  assistantIds: string[];
  retryInFlight: boolean;
  onRetryChat: () => void;
  onCarryOnChat: (() => void) | null;
  chatRetryTooltipText: string | null;
}) {
  const pendingRetry = useAtomValue(pendingChatRetryAtomFamily(subChatId));
  const groupHasOutput = useAtomValue(
    useMemo(
      () => atom((get) => hasTurnOutput(assistantIds.map((id) => get(messageAtomFamily(id))))),
      [assistantIds],
    ),
  );
  const onContinue = groupHasOutput ? onCarryOnChat : null;
  // A login switch recovers only once it lands, so the action is picked then: output may have come.
  // Set during render, so a switch landing before this render's effects still reads it.
  const recoverRef = useRef(onRetryChat);
  recoverRef.current = onContinue ?? onRetryChat;
  const loginRemoved = useIsLoginRemoved(chatId);
  const limitWait = useLimitWait(subChatId);
  if (limitWait) return <LimitWaitLine chatId={chatId} wait={limitWait} />;
  return (
    <div className="px-2 mt-1 flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
      {pendingRetry && !retryInFlight && (
        <p role="status" className="min-w-0 flex-[1_1_16rem] py-1 text-sm text-muted-foreground">
          {chatStopReason({
            category: pendingRetry.errorCategory,
            canContinue: onContinue !== null,
            isLoginRemoved: loginRemoved,
          })}
        </p>
      )}
      <div className="ml-auto flex max-w-full flex-wrap justify-end gap-1">
        <ContinueAfterUsageLimit
          chatId={chatId}
          usageLimited={pendingRetry?.errorCategory === 'RATE_LIMIT_SDK'}
          onRetry={() => recoverRef.current()}
        />
        {/* Sending on the login that is gone could only fail again. */}
        {!loginRemoved &&
          (onContinue ? (
            <RetryActionButton
              icon={Play}
              onClick={onContinue}
              disabled={retryInFlight}
              ariaLabel="Continue from where the chat stopped"
              label="Continue"
              tooltipText={[
                'Picks up where the agent stopped. Nothing is redone.',
                chatRetryTooltipText,
              ]
                .filter(Boolean)
                .join(' ')}
            />
          ) : (
            <RetryActionButton
              onClick={onRetryChat}
              disabled={retryInFlight}
              ariaLabel={retryInFlight ? 'Retrying chat send' : 'Retry chat send'}
              ariaBusy={retryInFlight}
              label={retryInFlight ? 'Retrying...' : 'Retry'}
              tooltipText={chatRetryTooltipText ?? undefined}
            />
          ))}
      </div>
    </div>
  );
}

/** A question stuck to the top hides the reply passing beside its bubble, and only then: at the very
 * start of a chat it is stuck too, with nothing behind it. */
const QUESTION_ROW_CLASS = cn(
  'group/question relative isolate before:pointer-events-none before:absolute before:inset-x-0 before:-top-4 before:-bottom-4 before:-z-10 before:opacity-0',
  'before:bg-background/80 before:backdrop-blur-xl dark:before:bg-transparent dark:before:backdrop-blur-3xl dark:before:backdrop-brightness-60 before:mask-b-from-[calc(100%-1rem)] before:mask-x-from-[calc(100%-0.5rem)]',
  '[@container_transcript_scroll-state(scrollable:top)]:stuck:before:opacity-100',
);

function areGroupPropsEqual(
  prev: IsolatedMessageGroupProps,
  next: IsolatedMessageGroupProps,
): boolean {
  return (
    prev.userMsgId === next.userMsgId &&
    prev.UserBubbleComponent === next.UserBubbleComponent &&
    areIsolatedChatSharedPropsEqual(prev, next)
  );
}

export const IsolatedMessageGroup = memo(function IsolatedMessageGroup({
  userMsgId,
  subChatId,
  chatId,
  taskId,
  isMobile,
  sandboxSetupStatus,
  stickyTopClass,
  sandboxSetupError,
  onRetrySetup,
  UserBubbleComponent,
  ToolCallComponent,
  MessageGroupWrapper,
  toolRegistry,
  showChatRetryControl,
  retryInFlight,
  onRetryChat,
  onCarryOnChat,
  chatRetryTooltipText,
}: IsolatedMessageGroupProps) {
  const isOrphanAnchor = userMsgId.startsWith(ORPHAN_ANCHOR_PREFIX);
  const startRef = useRevealedMessage<HTMLDivElement>(userMsgId, subChatId);

  // Subscribe to per-subChat atoms for split view support.
  // Each pane reads from its own isolated atoms (keyed by subChatId).
  // For orphan anchors, messageAtomFamily returns undefined (no real message) — that's expected.
  const userMsg = useAtomValue(messageAtomFamily(userMsgId));
  const assistantIds = useAtomValue(
    assistantIdsForSubChatMsgAtomFamily(`${subChatId}:${userMsgId}`),
  );
  const isLastGroup = useAtomValue(
    isLastUserMessageForSubChatAtomFamily(`${subChatId}:${userMsgId}`),
  );
  const isFirstGroup = useAtomValue(
    isFirstUserMessageForSubChatAtomFamily(`${subChatId}:${userMsgId}`),
  );
  const isStreaming = useAtomValue(isStreamingForSubChatAtomFamily(subChatId));
  const showMessageJson = useAtomValue(showMessageJsonAtom);
  const onRollback = useAtomValue(rollbackHandlerAtom);
  const isRollingBack = useAtomValue(isRollingBackAtom);
  const isFlowRunIncomplete = useAtomValue(flowRunIncompleteAtomFamily(subChatId));
  const isBotHome = useBotColour() !== null;
  const hasGitContext = useAtomValue(chatHasGitContextAtomFamily(subChatId));

  // Extract user message content, for a sub-agent's job without Frink's own instructions
  const rawTextContent =
    subAgentJobSchema.safeParse(userMsg?.metadata).data?.job ??
    (userMsg?.parts
      ?.filter((p: { type: string }) => p.type === 'text')
      .map((p: { text?: string }) => p.text)
      .join('\n') ||
      '');

  const messageImages =
    userMsg?.parts?.filter((p: { type: string }) => p.type === 'data-image') || [];

  // Display-only cards (answered questions, a Frink update) come off metadata, never the text.
  // SAFETY: persisted message JSON; each field is parsed by its reader below.
  const metadata = userMsg?.metadata as
    | { answeredQuestions?: unknown; triggerSummary?: unknown }
    | undefined;
  const answeredQuestions = readAnsweredQuestions(metadata?.answeredQuestions);
  const triggerSummary = useMemo(() => coerceTriggerSummary(metadata?.triggerSummary), [metadata]);

  const wake = useMemo(() => subAgentWakeSchema.safeParse(metadata).data, [metadata]);

  // Trigger-spawned chats carry the trigger card as their first user message. It is an immutable
  // origin (an external event that happened) — suppress rollback so it can't be rewritten/emptied.
  const isTriggerOrigin = rawTextContent.startsWith(TRIGGER_BUBBLE_MARKER);

  // Extract text mentions (quote/diff) to render separately above sticky block
  // NOTE: useMemo must be called before any early returns to follow Rules of Hooks
  const { textMentions, cleanedText: textContent } = useMemo(
    () => extractTextMentions(rawTextContent),
    [rawTextContent],
  );
  const { images: imageParts, pictures } = splitPagePictures(messageImages, textMentions);

  // Orphan anchor group: assistant-only (no user bubble). Same retry / working-row rules as the
  // main path when this group is last — omitting them here hid controls for leading-assistant threads.
  const showRetryAfterGroup = showChatRetryControl && isLastGroup && !taskId && !isStreaming;
  const workingRow = isLastGroup && sandboxSetupStatus === 'ready' && (
    <WorkingRow subChatId={subChatId} messageId={assistantIds.at(-1)} isStreaming={isStreaming} />
  );

  // Everything below the message that started the turn. Assistant messages are memoized.
  const replies = (
    <>
      {assistantIds.length > 0 && (
        <MemoizedAssistantMessages
          assistantMsgIds={assistantIds}
          subChatId={subChatId}
          chatId={chatId}
          isMobile={isMobile}
        />
      )}
      {showRetryAfterGroup && (
        <ChatRetryAfterGroupRow
          chatId={chatId}
          subChatId={subChatId}
          assistantIds={assistantIds}
          retryInFlight={retryInFlight}
          onRetryChat={onRetryChat}
          onCarryOnChat={onCarryOnChat}
          chatRetryTooltipText={chatRetryTooltipText}
        />
      )}
      {workingRow}
      <BotTurnWork userMsgId={userMsgId} />
    </>
  );

  if (isOrphanAnchor) {
    const hasContent =
      assistantIds.length > 0 || Boolean(workingRow && isStreaming) || showRetryAfterGroup;
    if (!hasContent) return null;
    return <MessageGroupWrapper isLastGroup={isLastGroup}>{replies}</MessageGroupWrapper>;
  }

  if (!userMsg) return null;

  if (wake) {
    return (
      <MessageGroupWrapper isLastGroup={isLastGroup}>
        <BotTurnDay userMsgId={userMsgId} />
        <SubAgentWakeLine wake={wake} />
        <LimitCarryOnNote metadata={userMsg.metadata} />
        {replies}
      </MessageGroupWrapper>
    );
  }

  // Show cloning when sandbox is being set up
  const isCloning = sandboxSetupStatus === 'cloning';
  const hasNoAssistants = assistantIds.length === 0;
  const shouldShowCloning = isCloning && isLastGroup && hasNoAssistants;

  // Show setup error if sandbox setup failed
  const hasSetupError = sandboxSetupStatus === 'error';
  const shouldShowSetupError = hasSetupError && isLastGroup && hasNoAssistants;

  // Check if this is an image-only message (no text content and no text mentions)
  const isImageOnlyMessage =
    imageParts.length > 0 && !textContent.trim() && textMentions.length === 0;
  const isAttachmentOnlyMessage =
    !textContent.trim() && (imageParts.length > 0 || textMentions.length > 0);
  const shouldRenderPlanAcceptedCard = isPlanApprovalTriggerText(textContent);
  const showRollback =
    !!onRollback &&
    !isBotHome &&
    !isOrphanAnchor &&
    !isTriggerOrigin &&
    !isFlowRunIncomplete &&
    !isStreaming &&
    !isRollingBack;

  const revertMenu = showRollback && (
    <RevertMenu
      withCode={hasGitContext && !isFirstGroup}
      onRevert={(what) => onRollback(userMsgId, rawTextContent, what)}
    />
  );

  return (
    <MessageGroupWrapper isLastGroup={isLastGroup}>
      <div ref={startRef} />
      <BotTurnDay userMsgId={userMsgId} />
      {/* Attachments - NOT sticky (only when there's also text) */}
      {imageParts.length > 0 && !isImageOnlyMessage && (
        <div className="mb-2 pointer-events-auto">
          <UserBubbleComponent
            messageId={userMsgId}
            textContent=""
            imageParts={imageParts}
            skipTextMentionBlocks
          />
        </div>
      )}

      {/* Text mentions (quote/diff/pasted) - NOT sticky */}
      {textMentions.length > 0 && (
        <div className="mb-2 flex justify-end pointer-events-auto">
          <TextMentionBlocks mentions={textMentions} pictures={pictures} />
        </div>
      )}

      {/* User message text - sticky (or attachment-only summary bubble) */}
      <div
        data-user-message-id={userMsgId}
        className={cn(
          '[&>div]:mb-4! pointer-events-auto sticky z-10 [container-type:scroll-state]',
          stickyTopClass,
          // A picture is too tall to stay in sight over the reply below it.
          (isBotHome || isImageOnlyMessage) && 'static',
        )}
      >
        <div className={QUESTION_ROW_CLASS}>
          {isAttachmentOnlyMessage && !isImageOnlyMessage ? (
            <div className="flex items-center justify-end gap-1" data-user-bubble>
              {revertMenu}
              <div
                className={cn(USER_BUBBLE_CLASS, 'text-muted-foreground italic whitespace-normal')}
              >
                {formatAttachmentSummaryLabel(imageParts.length, textMentions)}
              </div>
            </div>
          ) : shouldRenderPlanAcceptedCard ? (
            <div className="flex items-center justify-end gap-1" data-user-bubble>
              {revertMenu}
              <div className={cn(USER_BUBBLE_CLASS, 'text-muted-foreground whitespace-normal')}>
                {PLAN_ACCEPTED_LABEL}
              </div>
            </div>
          ) : (
            <UserBubbleComponent
              messageId={userMsgId}
              textContent={textContent}
              answeredQuestions={answeredQuestions ?? undefined}
              triggerSummary={triggerSummary}
              imageParts={isImageOnlyMessage ? imageParts : []}
              skipTextMentionBlocks={!isImageOnlyMessage}
              action={revertMenu}
            />
          )}
        </div>

        {/* Cloning indicator */}
        {shouldShowCloning && (
          <div className="mt-4">
            <ToolCallComponent
              icon={toolRegistry['tool-cloning']?.icon ?? GitBranch}
              title={toolRegistry['tool-cloning']?.title({ type: 'cloning' }) || 'Cloning...'}
              isPending={true}
              isError={false}
            />
          </div>
        )}

        {/* Setup error with retry */}
        {shouldShowSetupError && (
          <div className="mt-4 p-3 bg-destructive/10 border border-destructive/20 rounded-lg">
            <div className="flex items-center gap-2 text-destructive text-sm">
              <span>
                Failed to set up sandbox
                {sandboxSetupError ? `: ${sandboxSetupError}` : ''}
              </span>
              {onRetrySetup && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="px-2 py-1 text-sm hover:bg-destructive/20 rounded"
                  onClick={onRetrySetup}
                >
                  Retry
                </Button>
              )}
            </div>
          </div>
        )}
      </div>

      <LimitCarryOnNote metadata={userMsg.metadata} />

      {/* User message JSON display (dev only) */}
      {import.meta.env.DEV && showMessageJson && (
        <div className="pointer-events-auto mt-1 mb-2">
          <MessageJsonDisplay message={userMsg} label="User" />
        </div>
      )}

      {replies}
    </MessageGroupWrapper>
  );
}, areGroupPropsEqual);
