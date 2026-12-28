import type { ActiveOverlay } from '../atoms';

type ShownChat = {
  activeOverlay: ActiveOverlay;
  isSplitShown: boolean;
  paneChatId: string | null;
  selectedChatId: string | null;
};

/** The chat on screen, or null while a page covers it. */
export function chatOnScreen(shown: ShownChat): string | null {
  if (shown.activeOverlay) return null;
  return shown.isSplitShown ? shown.paneChatId : shown.selectedChatId;
}
