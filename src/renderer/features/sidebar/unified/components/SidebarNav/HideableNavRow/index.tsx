import { useAtom, useAtomValue } from 'jotai';
import { type ReactElement, type ReactNode, useRef } from 'react';
import { toast } from 'sonner';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';
import { customHotkeysAtom, type HideableSidebarRow, hiddenSidebarRowsAtom } from '@/lib/atoms';
import { getResolvedKeys, keysToDisplayPlatform } from '@/lib/hotkeys';
import { isMacOS } from '@/lib/utils/platform';

const HIDDEN_TEXT: Record<HideableSidebarRow, string> = {
  flows: 'Flows is hidden, with its chats.',
  workqueue: 'Hidden until something in it needs you.',
  plugins: 'Hidden.',
};

type Props = {
  row: HideableSidebarRow;
  /** Something in it waits for the person, so it shows even while hidden. */
  needsYou?: boolean;
  children: ReactNode;
};

/** A sidebar row its right-click menu can hide. Cmd+K, its shortcut and Settings still reach it. */
export function HideableNavRow({ row, needsYou = false, children }: Props): ReactElement | null {
  const [hiddenRows, setHiddenRows] = useAtom(hiddenSidebarRowsAtom);
  const customHotkeys = useAtomValue(customHotkeysAtom);
  const rowRef = useRef<HTMLDivElement>(null);
  const chosenRef = useRef<((closing: Event) => void) | null>(null);
  const isHidden = hiddenRows.includes(row);
  if (isHidden && !needsYou) return null;

  const show = () => setHiddenRows((rows) => rows.filter((hidden) => hidden !== row));
  const hide = (closing: Event) => {
    const list = rowRef.current?.closest('nav');
    setHiddenRows((rows) => [...rows, row]);
    const action = { label: 'Undo', onClick: show };
    if (needsYou) {
      toast('It hides once nothing in it needs you.', { action });
      return;
    }
    // The row is gone, so the list keeps the keyboard and Tab goes on from its first row.
    closing.preventDefault();
    list?.focus();
    const keys = getResolvedKeys('go-to-anything', customHotkeys);
    const where = keys?.length
      ? `Find it with ${keysToDisplayPlatform(keys, isMacOS())}.`
      : 'Settings can show it again.';
    toast(`${HIDDEN_TEXT[row]} ${where}`, { action });
  };

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div ref={rowRef}>{children}</div>
      </ContextMenuTrigger>
      <ContextMenuContent
        onCloseAutoFocus={(event) => {
          // Done only now, so the menu's own words don't change while it fades.
          chosenRef.current?.(event);
          chosenRef.current = null;
        }}
      >
        {isHidden ? (
          <ContextMenuItem onSelect={() => (chosenRef.current = show)}>
            Always show in sidebar
          </ContextMenuItem>
        ) : (
          <ContextMenuItem onSelect={() => (chosenRef.current = hide)}>
            Hide from sidebar
          </ContextMenuItem>
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
}
