import { Button } from '@benord-labs/frink-primitives';
import { useAtom, useAtomValue } from 'jotai';
import { PanelRight } from 'lucide-react';
import type { ReactElement } from 'react';
import { chatPanelsAtomFamily } from '@/lib/atoms/side-panel-dock';
import { botPageAtom } from '@/lib/bot/bot-chat';

/** The toggle is gone once the pane is there, so the keyboard moves into the pane. */
function focusPane(): void {
  document.querySelector<HTMLElement>('[data-bot-pane] [role="tab"][data-state="active"]')?.focus();
}

/** Opens the pane beside the bot's chat. The pane has its own way to close. */
export function BotPaneToggle({ chatId }: { chatId: string }): ReactElement | null {
  const [{ open }, setPanels] = useAtom(chatPanelsAtomFamily(chatId));
  const hasPage = useAtomValue(botPageAtom) !== null;
  if (open || hasPage) return null;
  return (
    <Button
      variant="ghost"
      size="sm"
      iconOnly
      aria-label="Show side pane"
      className="no-drag size-7 shrink-0 rounded-full p-0 text-foreground"
      onClick={() => {
        setPanels({ open: true });
        requestAnimationFrame(focusPane);
      }}
    >
      <PanelRight className="size-4" aria-hidden />
    </Button>
  );
}
