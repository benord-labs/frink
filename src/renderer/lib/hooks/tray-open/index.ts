import { useSetAtom } from 'jotai';
import { useCallback, useEffect, useRef } from 'react';
import type { TrayTarget } from '../../../../shared/types/tray';
import { useSettingsNavigation } from '../../../hooks/useSettingsNavigation';
import { useOpenBot } from '../../bot/use-open-bot';
import { messageReveal, revealedCardAtom } from '../../agent-chat/agents/reveal-card';
import { getUrlParam } from '../../utils/url-params';
import {
  leaveOverlayStackForChatSurfaceAtom,
  openDestinationAtom,
} from '../../atoms/agent-navigation-atoms';

type Route = {
  isMobile: boolean;
  isSplitActive: boolean;
  fillActivePane: (chatId: string) => void;
  selectChat: (chatId: string) => void;
};

/** The page of Settings each target opens. */
const SETTINGS_TABS = { 'voice-settings': 'voice', accounts: 'models' } as const;

type Destinations = {
  leaveOverlays: () => void;
  /** Opens one of Frink's own pages. */
  openPage: (page: 'where-was-i' | 'workqueue') => void;
  /** Opens the bot's chat, wherever `showChat` puts one. */
  openBot: () => void;
  /** Opens Settings at one of its pages. */
  openSettings: (tab: (typeof SETTINGS_TABS)[keyof typeof SETTINGS_TABS]) => void;
  /** Scrolls the opened chat to one of its replies. */
  revealMessage: (messageId: string, subChatId: string) => void;
};

/** Shows a chat in front, in the active pane when split. An open Flow editor is never dismissed for
 * this: the chat waits behind it, selected. */
function showChat(chatId: string, route: Route, leaveOverlays: () => void): void {
  leaveOverlays();
  if (!route.isMobile && route.isSplitActive) route.fillActivePane(chatId);
  else route.selectChat(chatId);
}

/** Shows a menu bar row's target: its chat, the bot's, or a page. */
export function routeTrayTarget(target: TrayTarget, route: Route, destinations: Destinations) {
  if ('view' in target) {
    const { view } = target;
    if (view === 'workqueue' || view === 'where-was-i') destinations.openPage(view);
    else if (view === 'bot') destinations.openBot();
    else destinations.openSettings(SETTINGS_TABS[view]);
    return;
  }
  showChat(target.chatId, route, destinations.leaveOverlays);
  if (target.messageId && target.subChatId)
    destinations.revealMessage(target.messageId, target.subChatId);
}

/** Takes parameters out of the window's address, so a reload does not follow them again. */
function takeUrlParams(...names: string[]): (string | null)[] {
  const values = names.map(getUrlParam);
  const url = new URL(window.location.href);
  for (const name of names) url.searchParams.delete(name);
  window.history.replaceState(window.history.state, '', url);
  return values;
}

/** Follows clicks on the menu bar (system tray) rows sent from the main process. Returns what opens
 * such a target, for rows inside the window that lead to the same places. */
export function useTrayOpen(route: Route): (target: TrayTarget) => void {
  const leaveOverlays = useSetAtom(leaveOverlayStackForChatSurfaceAtom);
  const openDestination = useSetAtom(openDestinationAtom);
  const reveal = useSetAtom(revealedCardAtom);
  const { openSettingsTab } = useSettingsNavigation();
  const routeRef = useRef(route);
  routeRef.current = route;
  const openBot = useOpenBot((chatId) => showChat(chatId, routeRef.current, leaveOverlays));
  // A window reopened on macOS carries where it leads in its URL.
  useEffect(() => {
    const view = getUrlParam('view');
    if (view === 'workqueue' || view === 'where-was-i') {
      takeUrlParams('view');
      openDestination(view);
    } else if (view === 'bot') {
      takeUrlParams('view');
      openBot();
    } else if (view === 'voice-settings' || view === 'accounts') {
      takeUrlParams('view');
      openSettingsTab(SETTINGS_TABS[view]);
    }
    if (!getUrlParam('message')) return;
    const [messageId, subChatId] = takeUrlParams('message', 'tab');
    if (messageId && subChatId) reveal(messageReveal(messageId, subChatId));
  }, [openDestination, openBot, openSettingsTab, reveal]);
  const openTarget = useCallback(
    (target: TrayTarget) =>
      routeTrayTarget(target, routeRef.current, {
        leaveOverlays,
        openPage: openDestination,
        openBot,
        openSettings: openSettingsTab,
        revealMessage: (messageId, subChatId) => reveal(messageReveal(messageId, subChatId)),
      }),
    [leaveOverlays, openDestination, openBot, openSettingsTab, reveal],
  );
  useEffect(() => window.desktopApi?.onTrayOpen?.(openTarget), [openTarget]);
  return openTarget;
}
