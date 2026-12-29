import { createContext, type MouseEvent, useContext } from 'react';
import { LAUNCH_FLAGS } from '../../../../shared/launch-flags';
import { isAllowedShellOpenExternalUrl } from '../../../../shared/shell-external-url';
import { isNewChatSentinelId } from '../../agent-chat/sentinel-ids';
import { useBotLook } from '../../bot/bot-chat';
import { isNarrowWindow } from '../../hooks/use-mobile';

/** The chat whose browser opens the links inside; null where there is none. */
export const LinkChatContext = createContext<string | null>(null);

type Click = Pick<MouseEvent, 'metaKey' | 'ctrlKey' | 'preventDefault'>;

/** Opens a clicked link: a website in the chat's own browser, and in the system browser with ⌘ or
 * Ctrl held, outside a chat, or for mail. An address the app never opens does nothing. A narrow
 * window has no room for a chat's browser, except in the bot's chat, where it fills the window. */
export function useOpenLink(): (event: Click, href: string | undefined) => void {
  const chatId = useContext(LinkChatContext);
  const hasBrowser = LAUNCH_FLAGS.inAppBrowser && chatId !== null && !isNewChatSentinelId(chatId);
  const isBot = useBotLook(chatId) !== null;
  return (event, href) => {
    event.preventDefault();
    if (!href || !isAllowedShellOpenExternalUrl(href)) return;
    const isWebsite = new URL(href.trim()).protocol !== 'mailto:';
    const isShown = hasBrowser && (isBot || !isNarrowWindow());
    if (isShown && isWebsite && !event.metaKey && !event.ctrlKey) {
      // Loaded on use, so text drawn on its own page stays free of the chat's stores.
      void import('./open-in-chat-browser').then((m) => m.openInChatBrowser(chatId, href.trim()));
      return;
    }
    void window.desktopApi.openExternal(href);
  };
}
