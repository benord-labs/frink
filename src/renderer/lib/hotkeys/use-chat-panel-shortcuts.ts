import { useStore } from 'jotai';
import type { Store } from 'jotai/vanilla/store';
import { useEffect, useRef } from 'react';
import { customHotkeysAtom } from '@/lib/atoms';
import {
  agentTabToToggle,
  chatPanelsAtomFamily,
  SIDE_PANEL_TAB_SHORTCUTS,
  SIDE_PANEL_TABS,
  type SidePanelAvailability,
  type SidePanelTab,
  setTerminalDisplayModeAtom,
  terminalDisplayModeAtom,
  terminalOpenAtomFamily,
  toggleSidePanelTabAtom,
} from '@/lib/atoms/side-panel-dock';
import { requestAddressFocus } from '@/lib/browser/browser-shortcuts';
import { focusChatInput } from '@/lib/focus-chat-input';
import { isMacOS } from '@/lib/utils/platform';
import { runChatShortcutAction } from '@/lib/work-queue/chat-owns-keyboard-shortcuts';
import { type HotkeyEventLike, matchesHotkey } from './match-hotkey';
import { isFieldReservedChord, toPlatformHotkey } from './platform-hotkey';
import { getResolvedHotkey } from './shortcut-registry';
import type { CustomHotkeysConfig, ShortcutActionId } from './types';

export type ChatPanelShortcut = SidePanelTab | 'terminal-mode';

const PANEL_SHORTCUTS: ReadonlyArray<readonly [ChatPanelShortcut, ShortcutActionId]> = [
  ...SIDE_PANEL_TABS.flatMap((tab) => {
    const id = SIDE_PANEL_TAB_SHORTCUTS[tab];
    return id ? [[tab, id] as const] : [];
  }),
  ['terminal-mode', 'toggle-terminal-mode'],
];

/** The panel shortcut `e` presses, honouring custom bindings and chords the focused field owns. */
export function matchChatPanelShortcut(
  e: HotkeyEventLike & Pick<KeyboardEvent, 'target'>,
  config: CustomHotkeysConfig,
  isMac: boolean,
): ChatPanelShortcut | null {
  for (const [shortcut, id] of PANEL_SHORTCUTS) {
    const hotkey = getResolvedHotkey(id, config);
    if (!hotkey) continue;
    const platformHotkey = toPlatformHotkey(hotkey, isMac);
    if (matchesHotkey(e, platformHotkey) && !isFieldReservedChord(platformHotkey, e.target, isMac))
      return shortcut;
  }
  return null;
}

function announce(message: string): void {
  const status = document.createElement('div');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  status.className = 'sr-only';
  status.textContent = message;
  document.body.appendChild(status);
  setTimeout(() => status.remove(), 1000);
}

/** The agent tab shown last, else the first the chat has; says so when it has none. */
function toggleAgentTab(store: Store, chatId: string, available: SidePanelAvailability): void {
  const tab = agentTabToToggle(store.get(chatPanelsAtomFamily(chatId)), available);
  if (tab) store.set(toggleSidePanelTabAtom, { chatId, tab });
  else announce('No agents, workflows or commands yet');
}

function runChatPanelShortcut(store: Store, chatId: string, shortcut: ChatPanelShortcut): void {
  if (shortcut === 'terminal-mode') {
    const mode = store.get(terminalDisplayModeAtom) === 'side-peek' ? 'bottom' : 'side-peek';
    store.set(setTerminalDisplayModeAtom, { chatId, mode });
    announce(`Terminal moved to ${mode === 'side-peek' ? 'sidebar' : 'bottom panel'}`);
    return;
  }
  const closesTerminal = shortcut === 'terminal' && store.get(terminalOpenAtomFamily(chatId));
  // Closing the terminal hands the keyboard back to the composer of the pane that had focus.
  const pane = document.activeElement?.closest('[data-pane-index]') ?? document;
  store.set(toggleSidePanelTabAtom, { chatId, tab: shortcut });
  if (closesTerminal) requestAnimationFrame(() => focusChatInput(pane));
  const panels = store.get(chatPanelsAtomFamily(chatId));
  if (shortcut === 'browser' && panels.open && panels.tab === 'browser')
    requestAddressFocus(chatId);
}

/** ⌘D Changes, ⌥⌘B Browser, ⌘J Terminal, ⌘⇧J terminal position and ⌥⌘A the agent tab shown
 * last, for the active pane only. */
export function useChatPanelShortcuts(
  chatId: string,
  isActivePane: boolean,
  available: SidePanelAvailability,
): void {
  const store = useStore();
  const latest = useRef({ isActivePane, available });
  latest.current = { isActivePane, available };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!latest.current.isActivePane) return;
      const shortcut = matchChatPanelShortcut(e, store.get(customHotkeysAtom), isMacOS());
      if (!shortcut) return;
      const { available } = latest.current;
      const tab = shortcut === 'terminal-mode' ? 'terminal' : shortcut;
      // The agent tabs come and go with what the chat runs, so ⌥⌘A always answers.
      if (tab !== 'agents' && !available[tab]) return;
      e.preventDefault();
      e.stopPropagation();
      runChatShortcutAction(store, true, () =>
        shortcut === 'agents'
          ? toggleAgentTab(store, chatId, available)
          : runChatPanelShortcut(store, chatId, shortcut),
      );
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [store, chatId]);
}
