import { atom, useAtom, useAtomValue } from 'jotai';
import { useCallback, useEffect, useState } from 'react';
import { activeOverlayAtom, selectedAgentChatIdAtom } from '../../atoms/agent-navigation-atoms';

type Owner = { id: symbol; chatId: string; selectedChatId: string | null };
const fullScreenBrowserAtom = atom<Owner | null>(null);

/** One temporary browser per window, tied to the chat and destination where it opened. */
export function useBrowserFullScreen(chatId: string, hasPage: boolean, isPaneActive = true) {
  const [id] = useState(() => Symbol('full-screen-browser'));
  const [owner, setOwner] = useAtom(fullScreenBrowserAtom);
  const selectedChatId = useAtomValue(selectedAgentChatIdAtom);
  const overlay = useAtomValue(activeOverlayAtom);
  const canOpen = hasPage && overlay === null;
  const fullScreen =
    canOpen &&
    isPaneActive &&
    owner?.id === id &&
    owner.chatId === chatId &&
    owner.selectedChatId === selectedChatId;
  const exit = useCallback(
    () => setOwner((current) => (current?.id === id ? null : current)),
    [id, setOwner],
  );
  const toggle = useCallback(() => {
    setOwner((current) => {
      if (current?.id === id) return null;
      return canOpen ? { id, chatId, selectedChatId } : current;
    });
  }, [canOpen, chatId, id, selectedChatId, setOwner]);

  useEffect(() => {
    if (!fullScreen) exit();
  }, [exit, fullScreen]);
  useEffect(() => exit, [exit]);

  return { fullScreen, toggle, exit };
}
