/* eslint-disable max-lines, max-lines-per-function */
/**
 * Hotkeys manager for Agents
 * Centralized keyboard shortcut handling
 */

import { useSetAtom } from 'jotai';
import * as React from 'react';
import { useCallback, useMemo } from 'react';
import { type CustomHotkeysConfig, openDestinationAtom } from '../../../lib/atoms';
import {
  ALL_SHORTCUT_ACTIONS,
  getResolvedHotkey,
  isFieldReservedChord,
  matchesHotkey,
  type ShortcutActionId,
  toPlatformHotkey,
} from '../../../lib/hotkeys';
import { exceptBrowserKeys } from '../../../lib/browser/keys/browser-keys';
import { isMac } from '../../../lib/utils';
import {
  AGENT_ACTIONS,
  type AgentActionContext,
  executeAgentAction,
  getAvailableAgentActions,
} from './agents-actions';

// ============================================================================
// ACTION ID MAPPING
// ============================================================================

/**
 * Shortcut IDs whose agent action carries a different name. Every other shortcut
 * ID doubles as its action ID, so the reverse map below fills in the 1:1 pairs.
 *
 * Order matters: when two shortcuts share one action ID the last one registered
 * wins, so `create-new-agent` resolves back to `new-agent`, not `new-workspace`.
 */
const SHORTCUT_ACTION_OVERRIDES: Partial<Record<ShortcutActionId, string>> = {
  'show-shortcuts': 'open-shortcuts',
  'new-workspace': 'create-new-agent',
  'new-agent': 'create-new-agent',
  'search-in-chat': 'toggle-chat-search',
};

// Reverse mapping: action ID -> shortcut ID
const ACTION_TO_SHORTCUT_MAP: Record<string, ShortcutActionId> = Object.fromEntries(
  ALL_SHORTCUT_ACTIONS.map((a) => [SHORTCUT_ACTION_OVERRIDES[a.id] ?? a.id, a.id]),
);

export { matchesHotkey };

// ============================================================================
// TYPES
// ============================================================================

/** Everything an action can read or call, plus what only the manager itself consumes. */
type AgentsHotkeysManagerConfig = AgentActionContext & {
  /** Prepare a destination before its action mutates chat/files/split state. */
  onBeforeAction?: (actionId: string) => boolean | Promise<boolean>;
  customHotkeysConfig?: CustomHotkeysConfig;
};

type UseAgentsHotkeysOptions = {
  enabled?: boolean;
  preventDefault?: boolean;
};

// Hotkeys that work even when focus is inside an input/textarea/contenteditable.
// Modifier-based shortcuts (Cmd/Ctrl+…) don't conflict with typing, so we allow
// them globally. Pane/layout, sidebar, and app-level actions are included so
// users don't have to blur the chat input to use shortcuts.
const GLOBAL_HOTKEYS = new Set([
  'open-shortcuts',
  'toggle-sidebar',
  'open-settings',
  'go-to-anything',
  'open-flows',
  'open-work-queue',
  'toggle-chat-search',
  'collapse-all-sidebar',
  'toggle-archived',
  'close-all-editor-files',
  'toggle-editor-layout',
  'focus-sidebar',
  'new-agent-split',
  'close-split',
  'archive-agent',
  'toggle-files',
  'file-search',
  'find-in-files',
  'open-file-in-editor',
  'open-branch-picker',
  'open-branch-delete-picker',
  'focus-input',
  'toggle-focus',
  'stop-generation',
  'switch-model',
  'toggle-terminal',
  'toggle-terminal-mode',
  'open-diff',
  'create-pr',
  'next-pane-group',
  'prev-pane-group',
  'next-pane',
  'prev-pane',
  'cycle-pane-layout',
  'grow-pane',
  'shrink-pane',
  'reset-pane-sizes',
  'reset-pane-zoom',
  'page-zoom-in',
  'page-zoom-out',
  'zoom-in-grow-pane',
  'zoom-out-shrink-pane',
  'zoom-pane-in',
  'zoom-pane-out',
  'reorder-pane-left',
  'reorder-pane-right',
]);

// Actions that run once per key press: auto-repeat while the chord is held must not archive
// whichever chat takes focus next, or flash the Go to box open and shut.
const NON_REPEATING_HOTKEYS = new Set(['archive-agent', 'go-to-anything']);

// Early-capture hotkeys (handled before general loop so they work from code editor / inputs)
const EARLY_HOTKEY_BINDINGS: Array<{ shortcutId: ShortcutActionId; actionId: string }> = [
  { shortcutId: 'toggle-sidebar', actionId: 'toggle-sidebar' },
  { shortcutId: 'show-shortcuts', actionId: 'open-shortcuts' },
  { shortcutId: 'open-settings', actionId: 'open-settings' },
  { shortcutId: 'search-in-chat', actionId: 'toggle-chat-search' },
  { shortcutId: 'next-pane-group', actionId: 'next-pane-group' },
  { shortcutId: 'prev-pane-group', actionId: 'prev-pane-group' },
];

function isEventInsideCodeEditorPanel(target: EventTarget | null): boolean {
  if (!(target instanceof Node)) return false;
  const panel = document.querySelector('[data-code-editor-panel="true"]');
  return panel instanceof Element && panel.contains(target);
}

// ============================================================================
// HOTKEYS MANAGER HOOK
// ============================================================================

export function useAgentsHotkeys(
  config: AgentsHotkeysManagerConfig,
  options: UseAgentsHotkeysOptions = {},
) {
  const { enabled = true, preventDefault = true } = options;
  const openDestination = useSetAtom(openDestinationAtom);

  const createActionContext = useCallback(
    (): AgentActionContext => ({
      setSelectedChatId: config.setSelectedChatId,
      setShowNewChatForm: config.setShowNewChatForm,
      setSidebarOpen: config.setSidebarOpen,
      setFilesSidebarOpen: config.setFilesSidebarOpen,
      setSettingsDialogOpen: config.setSettingsDialogOpen,
      setSettingsActiveTab: config.setSettingsActiveTab,
      openDestination,
      setFileSearchDialogOpen: config.setFileSearchDialogOpen,
      activateFilesSidebarSearch: config.activateFilesSidebarSearch,
      activateActivePaneFileSearch: config.activateActivePaneFileSearch,
      toggleChatSearch: config.toggleChatSearch,
      canShowFilesSidebar: config.canShowFilesSidebar,
      canSearchFiles: config.canSearchFiles,
      isFilesSidebarOpen: config.isFilesSidebarOpen,
      toggleEditorLayout: config.toggleEditorLayout,
      addEmptyPane: config.addEmptyPane,
      newChatAtPane: config.newChatAtPane,
      activePaneIndex: config.activePaneIndex,
      setActivePaneIndex: config.setActivePaneIndex,
      isSplitActive: config.isSplitActive,
      paneCount: config.paneCount,
      toggleActivePaneFileTree: config.toggleActivePaneFileTree,
      focusSidebar: config.focusSidebar,
      archiveFocusedChat: config.archiveFocusedChat,
      cycleLayout: config.cycleLayout,
      growPane: config.growPane,
      shrinkPane: config.shrinkPane,
      resetPaneSizes: config.resetPaneSizes,
      resetPaneZoom: config.resetPaneZoom,
      zoomIn: config.zoomIn,
      zoomOut: config.zoomOut,
      zoomPaneIn: config.zoomPaneIn,
      zoomPaneOut: config.zoomPaneOut,
      canToggleUnifiedSidebar: config.canToggleUnifiedSidebar,
    }),
    [
      config.setSelectedChatId,
      config.setShowNewChatForm,
      config.setSidebarOpen,
      config.setFilesSidebarOpen,
      config.setSettingsDialogOpen,
      config.setSettingsActiveTab,
      openDestination,
      config.setFileSearchDialogOpen,
      config.activateFilesSidebarSearch,
      config.activateActivePaneFileSearch,
      config.toggleChatSearch,
      config.canShowFilesSidebar,
      config.canSearchFiles,
      config.isFilesSidebarOpen,
      config.toggleEditorLayout,
      config.addEmptyPane,
      config.newChatAtPane,
      config.activePaneIndex,
      config.setActivePaneIndex,
      config.isSplitActive,
      config.paneCount,
      config.toggleActivePaneFileTree,
      config.focusSidebar,
      config.archiveFocusedChat,
      config.cycleLayout,
      config.growPane,
      config.shrinkPane,
      config.resetPaneSizes,
      config.resetPaneZoom,
      config.zoomIn,
      config.zoomOut,
      config.zoomPaneIn,
      config.zoomPaneOut,
      config.canToggleUnifiedSidebar,
    ],
  );

  const handleHotkeyAction = useCallback(
    async (actionId: string) => {
      const initialContext = createActionContext();
      const initialAction = getAvailableAgentActions(initialContext).find((a) => a.id === actionId);

      if (!initialAction) return;

      const preparation = config.onBeforeAction?.(actionId);
      if (preparation === false || (preparation instanceof Promise && !(await preparation))) return;

      const context = createActionContext();
      const action = getAvailableAgentActions(context).find(
        (candidate) => candidate.id === actionId,
      );
      if (!action) return;
      await executeAgentAction(actionId, context, 'hotkey');
    },
    [config.onBeforeAction, createActionContext],
  );

  // Listen for Cmd+N via IPC from main process (menu accelerator)
  React.useEffect(() => {
    if (!enabled) return;
    if (!window.desktopApi?.onShortcutNewAgent) return;

    const cleanup = window.desktopApi.onShortcutNewAgent(() => {
      handleHotkeyAction('create-new-agent');
    });

    return cleanup;
  }, [enabled, handleHotkeyAction]);

  // Get the resolved hotkey for a shortcut, respecting custom bindings
  const getHotkeyForAction = useCallback(
    (shortcutId: ShortcutActionId): string | null => {
      const customConfig = config.customHotkeysConfig || { version: 1, bindings: {} };
      const hotkey = getResolvedHotkey(shortcutId, customConfig);
      return hotkey && toPlatformHotkey(hotkey, isMac());
    },
    [config.customHotkeysConfig],
  );

  // Unified hotkey listener that respects custom configurations (early-capture actions)
  React.useEffect(() => {
    if (!enabled) return;
    const mac = isMac();

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const isInInput =
        target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable;

      for (const { shortcutId, actionId } of EARLY_HOTKEY_BINDINGS) {
        const hotkey = getHotkeyForAction(shortcutId);
        if (!hotkey || !matchesHotkey(e, hotkey)) continue;
        if (isFieldReservedChord(hotkey, e.target, mac)) continue;

        // Don't trigger unmodified single-key shortcuts when focus is in an input (e.g. "?" for shortcuts)
        if (isInInput && hotkey && !hotkey.includes('+')) continue;

        e.preventDefault();
        e.stopPropagation();
        if (shortcutId === 'search-in-chat' && isEventInsideCodeEditorPanel(e.target)) {
          window.dispatchEvent(new CustomEvent('editor:find'));
          return;
        }
        handleHotkeyAction(actionId);
        return;
      }
    };

    const listener = exceptBrowserKeys(handleKeyDown);
    window.addEventListener('keydown', listener, true);
    return () => window.removeEventListener('keydown', listener, true);
  }, [enabled, handleHotkeyAction, getHotkeyForAction]);

  // General hotkey handler for remaining actions (editor tab cycle handled in early block above)
  const actionsWithHotkeys = useMemo(
    () =>
      Object.values(AGENT_ACTIONS).filter(
        (action) =>
          action.hotkey !== undefined &&
          action.id !== 'create-new-agent' &&
          action.id !== 'toggle-sidebar' &&
          action.id !== 'open-shortcuts' &&
          action.id !== 'open-settings' &&
          action.id !== 'toggle-chat-search' &&
          action.id !== 'next-pane-group' &&
          action.id !== 'prev-pane-group',
      ),
    [],
  );

  const hotkeyMappings = useMemo(() => {
    const mappings: Array<{
      actionId: string;
      hotkeys: string[];
      isGlobal: boolean;
    }> = [];
    const customConfig = config.customHotkeysConfig ?? { version: 1, bindings: {} };
    const mac = isMac();

    for (const action of actionsWithHotkeys) {
      const shortcutId = ACTION_TO_SHORTCUT_MAP[action.id];
      // A null binding resolves to no hotkey everywhere else (Settings shows it unbound), so the
      // action's built-in default must not come back here as a fallback.
      if (shortcutId != null && customConfig.bindings[shortcutId] === null) continue;
      const resolved = shortcutId != null ? getResolvedHotkey(shortcutId, customConfig) : null;
      const hotkeys = resolved
        ? [resolved]
        : Array.isArray(action.hotkey)
          ? action.hotkey
          : [action.hotkey];
      if (hotkeys.length === 0 || !hotkeys[0]) continue;
      const isGlobal = GLOBAL_HOTKEYS.has(action.id);
      mappings.push({
        actionId: action.id,
        hotkeys: (hotkeys.filter(Boolean) as string[]).map((h) => toPlatformHotkey(h, mac)),
        isGlobal,
      });
    }

    return mappings;
  }, [actionsWithHotkeys, config.customHotkeysConfig]);

  React.useEffect(() => {
    if (!enabled) return;
    const mac = isMac();

    const runUnlessRepeat = (e: KeyboardEvent, actionId: string) => {
      if (e.repeat && NON_REPEATING_HOTKEYS.has(actionId)) return;
      handleHotkeyAction(actionId);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const isInInput =
        target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable;

      for (const mapping of hotkeyMappings) {
        if (isInInput && !mapping.isGlobal) continue;

        for (const hotkey of mapping.hotkeys) {
          if (matchesHotkey(e, hotkey) && !isFieldReservedChord(hotkey, e.target, mac)) {
            if (preventDefault) {
              e.preventDefault();
              e.stopPropagation();
            }
            runUnlessRepeat(e, mapping.actionId);
            return;
          }
        }
      }
    };

    const listener = exceptBrowserKeys(handleKeyDown);
    window.addEventListener('keydown', listener, true);
    return () => window.removeEventListener('keydown', listener, true);
  }, [enabled, preventDefault, hotkeyMappings, handleHotkeyAction]);

  return {
    executeAction: handleHotkeyAction,
    getAvailableActions: () => getAvailableAgentActions(createActionContext()),
    createActionContext,
  };
}
