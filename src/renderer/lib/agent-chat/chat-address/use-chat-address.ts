import { useEffect, useEffectEvent, useRef } from 'react';
import { getUrlParam } from '../../utils/url-params';

/** The window's address names a chat only as the window opens; from then on it follows the
 * selection, even when the chat surface unmounts for a while and the selection changes meanwhile. */
let hasReadAddress = false;

/** Opens the chat the window was opened with, then keeps the address on the selected chat. */
export function useChatAddress(
  selectedChatId: string | null,
  selectChat: (chatId: string | null) => void,
  onNewChat: () => void,
): void {
  // Skips the first write as the window opens, before the chat it names has been selected.
  const canWrite = useRef(hasReadAddress);
  const read = useEffectEvent(() => {
    if (hasReadAddress) return;
    hasReadAddress = true;
    const chatId = getUrlParam('chat');
    if (chatId) selectChat(chatId);
    else if (getUrlParam('newChat')) selectChat(null);
  });
  const write = useEffectEvent(() => {
    if (!canWrite.current) {
      canWrite.current = true;
      return;
    }
    if (selectedChatId === getUrlParam('chat')) return;
    const url = new URL(window.location.href);
    if (selectedChatId) {
      url.searchParams.set('chat', selectedChatId);
    } else {
      url.searchParams.delete('chat');
      onNewChat();
    }
    window.history.replaceState({}, '', url.pathname + url.search);
  });
  useEffect(() => read(), []);
  // Every render, because other writers change the address too.
  useEffect(() => write());
}
