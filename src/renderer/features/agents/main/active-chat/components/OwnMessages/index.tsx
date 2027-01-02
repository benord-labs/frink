/** Your own messages in this chat: marks beside the text that open into the list of them. A narrow
 * chat has no room beside it, so there the list opens from a button over the message box. */

import { List } from 'lucide-react';
import { type RefObject, useEffect, useRef, useState } from 'react';
import { Kbd } from '@/components/ui/kbd';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import type { OwnMessageLine } from '../../../../../../../shared/lib/own-message-line';
import { useOwnMessages } from '../../hooks/use-own-messages';

/** Below this many there is nothing to find. */
const FEWEST = 3;
const MOST_MARKS = 14;
/** Long enough to cross the gap between the marks and the list. */
const CLOSE_DELAY_MS = 200;

/** Shown while none of the loaded messages is yours and the older ones are not read yet. */
const OLDER_ONLY = ['older-1', 'older-2', 'older-3'].map((id) => ({ id, isLit: false }));

/** At most `MOST_MARKS` of them, evenly spread, always with the newest. */
function marks(lines: OwnMessageLine[], reading: string | null) {
  if (lines.length === 0) return OLDER_ONLY;
  const count = Math.min(lines.length, MOST_MARKS);
  const at = (i: number) => Math.round(((i + 1) * lines.length) / count) - 1;
  const readingAt = lines.findIndex(({ id }) => id === reading);
  const chosen = Array.from({ length: count }, (_, i) => at(i));
  const lit = chosen.find((index) => index >= readingAt);
  return chosen.map((index) => ({ id: lines[index].id, isLit: index === lit }));
}

type Props = {
  subChatId: string;
  containerRef: RefObject<HTMLElement | null>;
  hasOlder: boolean;
  hasKeyboard: boolean;
  /** Away from the chat's end, where the narrow pane's button belongs. */
  hasLeftBottom: boolean;
  onScrollToBottom: () => void;
};

export function OwnMessages({
  subChatId,
  containerRef,
  hasOlder,
  hasKeyboard,
  hasLeftBottom,
  onScrollToBottom,
}: Props) {
  const own = useOwnMessages({
    subChatId,
    container: containerRef,
    hasOlder,
    hasKeyboard,
    scrollToEnd: onScrollToBottom,
  });
  const [isOpen, setIsOpen] = useState(false);
  const closing = useRef<ReturnType<typeof setTimeout>>(undefined);
  const currentRow = useRef<HTMLButtonElement>(null);
  const isHovered = useRef(false);
  useEffect(() => () => clearTimeout(closing.current), []);

  if (own.lines.length < FEWEST && !hasOlder) return null;

  const setOpen = (open: boolean, byHover = false) => {
    clearTimeout(closing.current);
    isHovered.current = byHover;
    if (open) own.wantOlder();
    setIsOpen(open);
  };
  const hover = {
    onPointerEnter: (e: React.PointerEvent) => e.pointerType === 'mouse' && setOpen(true, true),
    onPointerLeave: (e: React.PointerEvent) => {
      if (e.pointerType === 'mouse')
        closing.current = setTimeout(() => setIsOpen(false), CLOSE_DELAY_MS);
    },
  };
  return (
    // Its own width decides which of the two shows: a chat outside split view has no pane to ask.
    <div className="@container/transcript pointer-events-none absolute inset-0 z-10">
      <Popover open={isOpen} onOpenChange={(open) => setOpen(open)}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label="Your messages in this chat"
            // A press while the marks are hovered would close what the hover opened.
            onClick={(e) => {
              if (!isOpen) return;
              e.preventDefault();
            }}
            {...hover}
            className={cn(
              'group/marks pointer-events-auto absolute right-4 bottom-[calc(var(--chat-dock-height)+2.75rem)] rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring',
              '@min-[50rem]/transcript:top-1/2 @min-[50rem]/transcript:right-2.5 @min-[50rem]/transcript:bottom-auto @min-[50rem]/transcript:-translate-y-1/2 @min-[50rem]/transcript:rounded-md @min-[50rem]/transcript:p-2',
              !hasLeftBottom && '@max-[50rem]/transcript:hidden',
            )}
          >
            <span className="glass-float block rounded-full border border-border p-2 shadow-md @min-[50rem]/transcript:hidden">
              <List className="size-4 text-muted-foreground" />
            </span>
            <span className="hidden flex-col items-end gap-2 @min-[50rem]/transcript:flex">
              {marks(own.lines, own.reading).map(({ id, isLit }) => (
                <span
                  key={id}
                  className={cn(
                    'h-0.5 rounded-full transition-[width,background-color] duration-150',
                    isLit
                      ? 'w-5 bg-foreground/80'
                      : 'w-3 bg-foreground/20 group-hover/marks:bg-foreground/35',
                  )}
                />
              ))}
            </span>
          </button>
        </PopoverTrigger>
        <PopoverContent
          side="left"
          align="center"
          sideOffset={6}
          collisionPadding={12}
          className="flex w-80 flex-col p-1"
          onPointerEnter={hover.onPointerEnter}
          onPointerLeave={hover.onPointerLeave}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            currentRow.current?.scrollIntoView({ block: 'center' });
            // The mouse only passing by must not take the person out of what they are typing.
            if (!isHovered.current) currentRow.current?.focus({ preventScroll: true });
          }}
          onCloseAutoFocus={(e) => {
            if (document.activeElement !== document.body) e.preventDefault();
          }}
        >
          <div className="max-h-[min(26rem,60vh)] overflow-y-auto overscroll-contain">
            {own.isLoadingOlder && (
              <p className="px-2.5 py-1.5 text-xs text-muted-foreground">Loading older messages…</p>
            )}
            {own.lines.map(({ id, line }) => (
              <button
                key={id}
                ref={id === own.reading ? currentRow : undefined}
                type="button"
                aria-current={id === own.reading || undefined}
                onClick={() => {
                  own.goTo(id);
                  setIsOpen(false);
                }}
                className={cn(
                  'block w-full truncate rounded-md px-2.5 py-1.5 text-left text-sm outline-none',
                  'hover:bg-foreground/5 focus-visible:bg-foreground/5',
                  id === own.reading ? 'font-medium text-foreground' : 'text-muted-foreground',
                )}
              >
                {line}
              </button>
            ))}
          </div>
          <div className="mt-1 flex justify-end gap-3 border-t border-border/50 px-2.5 pt-1.5 pb-0.5 text-xs text-muted-foreground">
            <span className="flex items-center gap-1">
              Previous <Kbd shortcutId="previous-own-message" />
            </span>
            <span className="flex items-center gap-1">
              Next <Kbd shortcutId="next-own-message" />
            </span>
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}
