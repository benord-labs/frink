import { splitViewAtom } from '../../atoms';
import { focusAgentChatAtom } from '../../atoms/agent-navigation-atoms';
import { showChatInPaneAtom } from '../../atoms/show-chat-in-pane';
import { openSidePanelTabAtom } from '../../atoms/side-panel-dock';
import { botChatAtom, botPageAtom } from '../../bot/bot-chat';
import { appStore } from '../../jotai-store';

/** Goes to a chat with its browser beside it. */
export function showChatBrowser(chatId: string): void {
  appStore.set(focusAgentChatAtom, chatId);
  // A split view shows the chats of its panes, whichever one is selected.
  if (appStore.get(splitViewAtom).chatIds.length > 1) appStore.set(showChatInPaneAtom, { chatId });
  // The bot's chat has no tabs: a page takes the place of its side pane.
  if (appStore.get(botChatAtom)?.chatId === chatId) {
    appStore.set(botPageAtom, { chatId, itemId: null });
  } else {
    appStore.set(openSidePanelTabAtom, { chatId, tab: 'browser' });
  }
}

/** Opens a link beside its chat, in that chat's Browser tab, rather than in another app. The page
 * opens on its own when the tab is shut; its menu still offers the system browser. */
export async function openInChatBrowser(chatId: string, url: string): Promise<void> {
  showChatBrowser(chatId);
  // Loaded on use: callers such as sidebar rows stay free of the IPC bridge.
  const { createBrowserActions } = await import('../browser-actions');
  createBrowserActions(chatId).openPage(url);
}
