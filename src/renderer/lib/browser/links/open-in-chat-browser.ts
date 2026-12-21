import { focusAgentChatAtom } from '../../atoms/agent-navigation-atoms';
import { openSidePanelTabAtom } from '../../atoms/side-panel-dock';
import { appStore } from '../../jotai-store';

/** Opens a link beside its chat, in that chat's Browser tab, rather than in another app. The page
 * opens on its own when the tab is shut; its menu still offers the system browser. */
export async function openInChatBrowser(chatId: string, url: string): Promise<void> {
  appStore.set(focusAgentChatAtom, chatId);
  appStore.set(openSidePanelTabAtom, { chatId, tab: 'browser' });
  // Loaded on use: callers such as sidebar rows stay free of the IPC bridge.
  const { createBrowserActions } = await import('../browser-actions');
  createBrowserActions(chatId).openPage(url);
}
