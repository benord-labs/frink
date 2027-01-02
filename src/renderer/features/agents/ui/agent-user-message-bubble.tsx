/* eslint-disable max-lines, max-lines-per-function */

import { Button } from '@benord-labs/frink-primitives';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { memo, type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { formatAttachmentSummaryLabel } from '@/lib/agent-chat/format-attachment-summary';
import {
  clearSearchHighlights,
  highlightSearchText,
} from '@/lib/agent-chat/search/highlight-search-text';
import { MentionChipContext } from '@/lib/mentions/mention-chip-context';
import { extractTaskBubbleData } from '@/lib/tasks/format-task-message';
import type { AnsweredQuestion } from '../../../../shared/lib/agent-questions/answered-questions';
import { parseMention } from '../../../../shared/lib/mentions/parse-mention';
import { isHiddenWakeMessage } from '../../../../shared/lib/message-markers/hidden-wake-marker';
import { parseTriggerBubbleMessage } from '../../../../shared/lib/trigger-bubble-marker';
import type { TriggerSummary } from '../../../../shared/lib/trigger-summary';
import { ChatMarkdownRenderer } from '../../../components/chat-markdown-renderer';
import { useChatMarkdownToggle } from '../../../hooks/use-chat-markdown-toggle';
import { useOverflowDetection } from '../../../hooks/use-overflow-detection';
import { useBotColour } from '../../../lib/bot/bot-chat';
import {
  BOT_ACCENT_CLASS,
  BOT_ACCENT_MUTED_CLASS,
  BOT_BUBBLE_CLASS,
  botAccentStyle,
} from '../../../lib/bot/bot-colours';
import { cn } from '../../../lib/utils';
import { parseSlashCommandDisplayParts } from '../commands/parse-slash-command-display';
import { dataImageSrc, splitPagePictures } from '../lib/message-parts';
import { USER_BUBBLE_CLASS } from '../main/chat-composer-shell-classes';
import {
  MentionChip,
  RenderFileMentions,
  TextMentionBlocks,
} from '../mentions/render-file-mentions';
import { useSearchHighlight, useSearchQuery } from '../search';
import { AnsweredQuestionsCard } from './AnsweredQuestionsCard';
import { AgentImageItem } from './agent-image-item';
import { MarkdownToggleButton } from './message-action-buttons';
import { TaskBubble } from './task-bubble';
import { TriggerBubble } from './trigger-bubble';

type AgentUserMessageBubbleProps = {
  messageId: string;
  textContent: string;
  /**
   * Display-only provenance from `message.metadata` — when present this message answered these
   * questions and renders as a card. Never part of `textContent`, so the model never sees it.
   */
  answeredQuestions?: AnsweredQuestion[];
  /** Display-only card from `message.metadata` for a message Frink wrote; the text stays the prompt. */
  triggerSummary?: TriggerSummary | null;
  imageParts?: Array<{
    data?: {
      filename?: string;
      url?: string;
      base64Data?: string;
      mediaType?: string;
    };
  }>;
  /** If true, renders only images and text - no TextMentionBlocks (they're rendered by parent) */
  skipTextMentionBlocks?: boolean;
  /** A control for this message, drawn beside the bubble. */
  action?: ReactNode;
  /** A borderless block, for a panel where a bordered card would read as a second input box. */
  flat?: boolean;
};

const FLAT_SHELL =
  'w-fit max-w-full rounded-md bg-foreground/4 px-2.5 py-2 text-sm whitespace-pre-wrap';

/** A mention in the rendered-markdown view draws as the same chip the plain view uses. */
function renderMentionChip(id: string): ReactNode {
  const mention = parseMention(id);
  return mention && <MentionChip mention={mention} />;
}

export const AgentUserMessageBubble = memo(function AgentUserMessageBubble({
  messageId,
  textContent,
  answeredQuestions,
  triggerSummary,
  imageParts: messageImages = [],
  skipTextMentionBlocks = false,
  action,
  flat = false,
}: AgentUserMessageBubbleProps) {
  const [isExpanded, setIsExpanded] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);
  // System-generated wake prompts (e.g. the Continue nudge) reach the agent but
  // never render — the user just sees the agent resume.
  const isHiddenWake = isHiddenWakeMessage(textContent);

  // Check for trigger bubble data first: a metadata card, else the in-text marker
  const parsedTrigger = useMemo(() => parseTriggerBubbleMessage(textContent), [textContent]);
  const triggerData = triggerSummary ?? parsedTrigger.triggerData;
  const triggerContext = parsedTrigger.triggerContext;
  const triggerFullPrompt = triggerSummary ? textContent : parsedTrigger.fullPrompt;

  // Check for task bubble data if no trigger data
  const { taskData, fullPrompt: taskFullPrompt } = useMemo(
    () =>
      triggerData
        ? { taskData: null, fullPrompt: triggerFullPrompt }
        : extractTaskBubbleData(textContent),
    [triggerData, triggerFullPrompt, textContent],
  );

  // Extract quote/diff mentions from the actual content (or full prompt if trigger/task)
  const contentToProcess = triggerData
    ? triggerFullPrompt
    : taskData
      ? taskFullPrompt
      : textContent;
  const { textMentions, commandName, commandText, cleanedText } = useMemo(
    () => parseSlashCommandDisplayParts(contentToProcess),
    [contentToProcess],
  );
  const { images: imageParts, pictures } = splitPagePictures(messageImages, textMentions);

  // Markdown render/raw toggle — only the user's prose (cleanedText) is markdown-renderable.
  const { renderMarkdown, showToggle, toggle } = useChatMarkdownToggle('user', cleanedText ?? '');

  // VS Code style overflow detection using ResizeObserver (no layout thrashing).
  // renderMarkdown is a dep: raw↔rendered changes height without changing textContent.
  const showGradient = useOverflowDetection(contentRef, [textContent, renderMarkdown]);

  // Search highlight support
  const highlights = useSearchHighlight(messageId, 0, 'text');
  const searchQuery = useSearchQuery();
  const currentHighlight = highlights.find((h) => h.isCurrent);

  // Determine if we should scroll for search (has current highlight in this message)
  const hasCurrentSearchHighlight = currentHighlight !== undefined;

  // Track previous highlight state to detect when search leaves this message
  const prevHadHighlight = useRef(false);

  // Scroll to current highlight within the user message bubble
  useEffect(() => {
    if (hasCurrentSearchHighlight && contentRef.current) {
      // Wait for DOM highlighting to be applied
      requestAnimationFrame(() => {
        const highlightEl = contentRef.current?.querySelector('.search-highlight-current');
        if (highlightEl) {
          highlightEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      });
    }

    // Reset scroll position when search leaves this message
    if (prevHadHighlight.current && !hasCurrentSearchHighlight && contentRef.current) {
      contentRef.current.scrollTop = 0;
    }

    prevHadHighlight.current = hasCurrentSearchHighlight;
  }, [hasCurrentSearchHighlight]);

  // Apply DOM-based highlighting after render
  useEffect(() => {
    if (!contentRef.current) return;

    highlightSearchText(
      contentRef.current,
      searchQuery,
      ({ offset }) => offset === currentHighlight?.offset,
    );

    return () => {
      if (contentRef.current) clearSearchHighlights(contentRef.current);
    };
  }, [searchQuery, currentHighlight?.offset]);

  // When expanded, we need to re-check overflow after the content changes
  const isOverflowing = showGradient && !isExpanded;
  const botColour = useBotColour();
  const isBotHome = botColour !== null;
  const plainShell = flat ? FLAT_SHELL : USER_BUBBLE_CLASS;
  const shell = isBotHome ? cn(BOT_BUBBLE_CLASS, BOT_ACCENT_CLASS) : plainShell;

  // After all hooks: hidden wake prompts render nothing.
  if (isHiddenWake) return null;

  // A card fills the column, so there is no room beside it: the control sits in its corner.
  const cardAction = action && <div className="absolute top-1.5 right-1.5">{action}</div>;

  // Answer messages are generated and text-only — never images or mentions — so the card replaces
  // the bubble body entirely. It keeps `data-user-bubble` (MessageGroup measures it for
  // `--user-message-height`) and the data-message-id/part triple (search scroll-to-match selector).
  if (answeredQuestions?.length) {
    return (
      <div className="flex justify-start" data-user-bubble>
        <div
          className="relative w-full"
          data-message-id={messageId}
          data-part-index={0}
          data-part-type="text"
        >
          <AnsweredQuestionsCard entries={answeredQuestions} />
          {cardAction}
        </div>
      </div>
    );
  }

  const hasText = !triggerData && Boolean(commandText || cleanedText);

  return (
    <div className="flex justify-start" data-user-bubble>
      <div
        className={cn('flex w-full flex-col gap-2', !flat && 'items-end', isBotHome && 'px-2')}
        style={botColour ? botAccentStyle(botColour) : undefined}
      >
        {/* Show attached images from stored message */}
        {imageParts.length > 0 && (
          <div className={cn('flex flex-wrap items-center gap-1.5', !flat && 'justify-end')}>
            {!hasText && action}
            {(() => {
              const images = imageParts.map((img, idx) => ({
                id: `${messageId}-img-${idx}`,
                filename: img.data?.filename || 'image',
                url: dataImageSrc(img.data),
              }));
              // Gallery navigation only cycles through images that have a source
              const allImages = images.filter((img) => img.url);

              return images.map((img, idx) => (
                <AgentImageItem
                  key={img.id}
                  id={img.id}
                  filename={img.filename}
                  url={img.url}
                  allImages={allImages}
                  imageIndex={idx}
                  large
                />
              ));
            })()}
          </div>
        )}
        {/* Show text mentions (quote/diff) as blocks above text bubble - only if not rendered by parent */}
        {!skipTextMentionBlocks && textMentions.length > 0 && (
          <TextMentionBlocks mentions={textMentions} pictures={pictures} />
        )}
        {/* Trigger bubble - clean summary for triggered tasks */}
        {/* The card stands in for the text, so it carries the search scroll-to-match anchor. */}
        {triggerData && (
          <div
            className="relative w-full"
            data-message-id={messageId}
            data-part-index={0}
            data-part-type="text"
          >
            <TriggerBubble
              data={triggerData}
              triggerContext={triggerContext}
              fullPrompt={triggerFullPrompt}
            />
            {imageParts.length === 0 && cardAction}
          </div>
        )}
        {/* Task bubble - show attached task metadata */}
        {taskData && (
          <div className="relative w-full">
            <TaskBubble data={taskData} />
            {!hasText && imageParts.length === 0 && cardAction}
          </div>
        )}
        {/* Text bubble with inline expand/collapse */}
        {hasText ? (
          <div className={cn('flex w-full items-center gap-1', !flat && 'justify-end')}>
            {action}
            <div className={shell}>
              <div className="relative">
                <div
                  ref={contentRef}
                  className={cn(
                    !isExpanded && 'max-h-[76px] overflow-hidden',
                    hasCurrentSearchHighlight && !isExpanded && 'overflow-y-auto',
                    // A mask, not a painted fade: the card is translucent under Transparency.
                    isOverflowing &&
                      !hasCurrentSearchHighlight &&
                      'mask-b-from-[calc(100%-2.5rem)]',
                  )}
                  data-message-id={messageId}
                  data-part-index={0}
                  data-part-type="text"
                  // A chip focused below the fold scrolls the clipped text; open the card instead.
                  onFocus={
                    isOverflowing
                      ? (e) => {
                          e.currentTarget.scrollTop = 0;
                          setIsExpanded(true);
                        }
                      : undefined
                  }
                >
                  {/* Render command text inline-highlighted, then user text after */}
                  {commandName && commandText && (
                    <span className="command-input-highlight" data-command-highlight={commandName}>
                      <span className="sr-only">{`Command: ${commandName} — `}</span>
                      <RenderFileMentions text={commandText} />
                    </span>
                  )}
                  {commandText && cleanedText ? ' ' : null}
                  {cleanedText &&
                    (renderMarkdown && showToggle ? (
                      // Mentions still draw as chips here, but ultrathink is not highlighted.
                      <MentionChipContext.Provider value={renderMentionChip}>
                        <ChatMarkdownRenderer content={cleanedText} size="sm" />
                      </MentionChipContext.Provider>
                    ) : (
                      <RenderFileMentions text={cleanedText} />
                    ))}
                </div>
              </div>
              {/* Card footer: expand/collapse left, markdown render/raw toggle right (shown only
                  when markdown is detected). Inside the card, so a stuck bubble never bleeds. */}
              {(isOverflowing || isExpanded || (showToggle && !isBotHome)) && (
                <div className="mt-1 flex items-center justify-between gap-2">
                  {isOverflowing || isExpanded ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setIsExpanded(!isExpanded)}
                      className={cn(
                        'flex w-fit gap-1 text-xs h-auto px-0',
                        isBotHome &&
                          cn(BOT_ACCENT_MUTED_CLASS, 'hover:bg-transparent hover:text-(--bot-ink)'),
                      )}
                    >
                      {isExpanded ? (
                        <>
                          <ChevronUp className="h-3 w-3" />
                          <span>Show less</span>
                        </>
                      ) : (
                        <>
                          <ChevronDown className="h-3 w-3" />
                          <span>Show more</span>
                        </>
                      )}
                    </Button>
                  ) : (
                    <span />
                  )}
                  {showToggle && !isBotHome && (
                    <MarkdownToggleButton rendered={renderMarkdown} onToggle={toggle} />
                  )}
                </div>
              )}
            </div>
          </div>
        ) : textMentions.length > 0 && !skipTextMentionBlocks ? (
          // Show "Using X" summary when no text but have attachments rendered inline
          <div
            className={cn(
              shell,
              isBotHome ? BOT_ACCENT_MUTED_CLASS : 'text-muted-foreground',
              'italic whitespace-normal',
            )}
          >
            {formatAttachmentSummaryLabel(imageParts.length, textMentions)}
          </div>
        ) : null}
      </div>
    </div>
  );
});
