import { useSetAtom } from 'jotai';
import { useEffect, useRef } from 'react';
import type { TrayTarget } from '../../../../shared/types/tray';
import { useSettingsNavigation } from '../../../hooks/useSettingsNavigation';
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
  openPage: (page: 'bot' | 'workqueue') => void;
  /** Opens Settings at one of its pages. */
  openSettings: (tab: (typeof SETTINGS_TABS)[keyof typeof SETTINGS_TABS]) => void;
  /** Scrolls the opened chat to one of its replies. */
  revealMessage: (messageId: string, subChatId: string) => void;
};

/** Shows a menu bar row's target: its chat (in the active pane when split) or a page. */
export function routeTrayTarget(target: TrayTarget, route: Route, destinations: Destinations) {
  if ('view' in target) {
    const { view } = target;
    if (view === 'workqueue' || view === 'bot') destinations.openPage(view);
    else destinations.openSettings(SETTINGS_TABS[view]);
    return;
  }
  // An open Flow editor is never dismissed for this: the chat waits behind it, selected.
  destinations.leaveOverlays();
  if (!route.isMobile && route.isSplitActive) route.fillActivePane(target.chatId);
  else route.selectChat(target.chatId);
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

/** Follows clicks on the menu bar (system tray) rows sent from the main process. */
export function useTrayOpen(route: Route) {
  const leaveOverlays = useSetAtom(leaveOverlayStackForChatSurfaceAtom);
  const openDestination = useSetAtom(openDestinationAtom);
  const reveal = useSetAtom(revealedCardAtom);
  const { openSettingsTab } = useSettingsNavigation();
  const routeRef = useRef(route);
  routeRef.current = route;
  // A window reopened on macOS carries where it leads in its URL.
  useEffect(() => {
    const view = getUrlParam('view');
    if (view === 'workqueue' || view === 'bot') {
      takeUrlParams('view');
      openDestination(view);
    } else if (view === 'voice-settings' || view === 'accounts') {
      takeUrlParams('view');
      openSettingsTab(SETTINGS_TABS[view]);
    }
    if (!getUrlParam('message')) return;
    const [messageId, subChatId] = takeUrlParams('message', 'tab');
    if (messageId && subChatId) reveal(messageReveal(messageId, subChatId));
  }, [openDestination, openSettingsTab, reveal]);
  useEffect(
    () =>
      window.desktopApi?.onTrayOpen?.((target) =>
        routeTrayTarget(target, routeRef.current, {
          leaveOverlays,
          openPage: openDestination,
          openSettings: openSettingsTab,
          revealMessage: (messageId, subChatId) => reveal(messageReveal(messageId, subChatId)),
        }),
      ),
    [leaveOverlays, openDestination, openSettingsTab, reveal],
  );
}
