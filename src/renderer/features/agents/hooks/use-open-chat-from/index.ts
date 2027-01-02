import { useSetAtom, useStore } from 'jotai';
import { useCallback } from 'react';
import { navigateToAgentChatAtom } from '@/lib/atoms';
import { useIsMobile } from '@/lib/hooks/use-mobile';
import { splitViewChatIdsAtom } from '../../atoms';
import { showChatInPaneAtom } from '../../../../lib/atoms/show-chat-in-pane';

/** Opens a chat in place of the one it is opened from: in that one's pane when the view is split. */
export function useOpenChatFrom(fromChatId: string): (chatId: string) => void {
  const store = useStore();
  const navigate = useSetAtom(navigateToAgentChatAtom);
  const showInPane = useSetAtom(showChatInPaneAtom);
  // A narrow window shows one chat, whatever the split was.
  const isMobile = useIsMobile();
  return useCallback(
    (chatId) => {
      const paneIndex = isMobile ? -1 : store.get(splitViewChatIdsAtom).indexOf(fromChatId);
      if (paneIndex === -1) navigate(chatId);
      else showInPane({ chatId, paneIndex });
    },
    [store, navigate, showInPane, isMobile, fromChatId],
  );
}
