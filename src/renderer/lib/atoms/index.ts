import { atom } from 'jotai';
import { atomWithStorage, RESET } from 'jotai/utils';
import type { AiProviderId } from '../../../shared/lib/ai-providers';
import { persistThinking } from './composer-persistence';

export {
  type ActiveOverlay,
  activeAppIdAtom,
  activeOverlayAtom,
  agentsSettingsDialogOpenAtom,
  appFocusRequestAtom,
  exitTransientDestinationForNavigationAtom,
  flowEditorDirtyAtom,
  flowsFocusRunAtom,
  flowsSelectedFlowIdAtom,
  focusAgentChatAtom,
  leaveOverlayStackForChatSurfaceAtom,
  navigateToAgentChatAtom,
  openAppAtom,
  openDestinationAtom,
  openFlowRunAtom,
} from './agent-navigation-atoms';
// ============================================
// RE-EXPORT FROM FEATURES/AGENTS/ATOMS (source of truth)
// ============================================

export {
  agentsSidebarOpenAtom,
  agentsSidebarWidthAtom,
  diffPanelLayoutAtom,
  enableTasksAtom,
  filteredDiffFilesAtomFamily,
  filteredSubChatIdAtomFamily,
  focusedDiffFileAtomFamily,
  isFillablePane,
  splitViewAtom,
  subChatFilesAtom,
} from '../../features/agents/atoms';

// ============================================
// DIALOG ATOMS (unique to lib/atoms)
// ============================================

// Settings dialog
export type SettingsTab =
  | 'usage'
  | 'workqueue'
  | 'permissions'
  | 'appearance'
  | 'preferences'
  | 'mobile'
  | 'models'
  | 'skills'
  | 'agents'
  | 'hooks'
  | 'mcp'
  | 'worktrees'
  | 'integrations'
  | 'debug'
  | 'keyboard'
  | 'voice'
  | `project-${string}`; // Dynamic project tabs
export const agentsSettingsDialogActiveTabAtom = atom<SettingsTab>('preferences');
/** The plugin whose page Settings → Plugins opens on. Leaving that page then leaves Settings too. */
export const settingsPluginAtom = atom<string | null>(null);

// Preferences - Extended Thinking (toggled from the model picker header)
// When enabled, Claude will use extended thinking for deeper reasoning. Default on for new installs.
// App-wide and owned by main (the phone toggles it too); this storage atom is the window's cache.
export const extendedThinkingCacheAtom = atomWithStorage<boolean>(
  'preferences:extended-thinking-enabled',
  true,
  undefined,
  { getOnInit: true },
);

export const extendedThinkingEnabledAtom = atom(
  (get) => get(extendedThinkingCacheAtom),
  (get, set, value: boolean | typeof RESET) => {
    const next = value === RESET ? true : value;
    if (get(extendedThinkingCacheAtom) === next) return;
    set(extendedThinkingCacheAtom, next);
    persistThinking(next);
  },
);

/** Hidden model family ids (agents: `<providerId>:<familyId ?? id>`); flows stay unfiltered. */
export const hiddenModelsAtom = atomWithStorage<string[]>('models:hidden', [], undefined, {
  getOnInit: true,
});

/** Rows the user may hide from the sidebar; Cmd+K, their shortcuts and Settings still open them. */
export type HideableSidebarRow = 'flows' | 'workqueue' | 'plugins';
export const hiddenSidebarRowsAtom = atomWithStorage<HideableSidebarRow[]>(
  'sidebar:hidden-rows',
  [],
  undefined,
  { getOnInit: true },
);

const flowChatsFilterAtom = atomWithStorage<boolean>('sidebar:hide-flow-chats', false, undefined, {
  getOnInit: true,
});

/** The chat sidebar leaves out chats a Flow opened, keeping the ones the user started: by its own
 * filter, or along with the Flows row. */
export const hideFlowChatsAtom = atom(
  (get) => get(flowChatsFilterAtom) || get(hiddenSidebarRowsAtom).includes('flows'),
  (_get, set, hide: boolean) => set(flowChatsFilterAtom, hide),
);

// Preferences - Sound Notifications
// When enabled, play a sound when agent completes work (if not viewing the chat)
export const soundNotificationsEnabledAtom = atomWithStorage<boolean>(
  'preferences:sound-notifications-enabled',
  true,
  undefined,
  { getOnInit: true },
);

// Preferences - Desktop Notifications
// When enabled, show a native notification when a turn completes while the window is unfocused
export const desktopNotificationsEnabledAtom = atomWithStorage<boolean>(
  'preferences:desktop-notifications-enabled',
  true,
  undefined,
  { getOnInit: true },
);

// Preferences - Prompt Cache Timer
// When enabled, the chat's workspace row counts down how long Claude's prompt cache stays warm
export const promptCacheTimerEnabledAtom = atomWithStorage<boolean>(
  'preferences:prompt-cache-timer-enabled',
  true,
  undefined,
  { getOnInit: true },
);

// Preferences - Analytics Opt-out
// When true, user has opted out of analytics tracking
export const analyticsOptOutAtom = atomWithStorage<boolean>(
  'preferences:analytics-opt-out',
  false, // Default to opt-in (false means not opted out)
  undefined,
  { getOnInit: true },
);

// ============================================
// CUSTOM HOTKEYS CONFIGURATION
// ============================================

import type { CustomHotkeysConfig } from '../hotkeys/types';

export type { CustomHotkeysConfig };

/**
 * Custom hotkey overrides storage
 * Maps action IDs to custom hotkey strings (or null for default)
 */
export const customHotkeysAtom = atomWithStorage<CustomHotkeysConfig>(
  'preferences:custom-hotkeys',
  { version: 1, bindings: {} },
  undefined,
  { getOnInit: true },
);

// ============================================
// UPDATE ATOMS
// ============================================

type UpdateStatus =
  | 'idle'
  | 'checking'
  | 'available'
  | 'downloading'
  | 'ready'
  | 'pending-restart'
  | 'error';

export type UpdateState = {
  status: UpdateStatus;
  version?: string;
  progress?: number; // 0-100
  bytesPerSecond?: number;
  transferred?: number;
  total?: number;
  error?: string;
};

export const updateStateAtom = atom<UpdateState>({ status: 'idle' });

// Track if app was just updated (to show "What's New" banner)
// This is set to true when app launches with a new version, reset when user dismisses
export const justUpdatedAtom = atom<boolean>(false);

// Store the version that triggered the "just updated" state
export const justUpdatedVersionAtom = atom<string | null>(null);

// ============================================
// DESKTOP/FULLSCREEN STATE ATOMS
// ============================================

// Whether app is running in Electron desktop environment
export const isDesktopAtom = atom<boolean>(false);

// Fullscreen state - null means not initialized yet
// null = not yet loaded, false = not fullscreen, true = fullscreen
export const isFullscreenAtom = atom<boolean | null>(null);

// ============================================
// ONBOARDING ATOMS
// ============================================

// Settings → Connect Claude account flow state.
// Controls whether ConnectClaudeAccountPage is shown.
export const anthropicOnboardingCompletedAtom = atomWithStorage<boolean>(
  'onboarding:anthropic-completed',
  false,
  undefined,
  { getOnInit: true },
);

export type PendingAccountAuthState = {
  accountId?: string;
  accountLabel: string;
  mode: 'add' | 'reauth';
  returnToSettings?: boolean;
  /** The provider whose connect page opens. */
  provider: AiProviderId;
};

// A pending account connect or reconnect; null = normal app flow.
// mode 'add' connects a new login, 'reauth' reconnects one that is signed out or missing.
export const pendingAccountAuthAtom = atom<PendingAccountAuthState | null>(null);

// ============================================
// SESSION INFO ATOMS (MCP, Plugins, Tools)
// ============================================

type MCPServerStatus = 'connected' | 'failed' | 'pending' | 'needs-auth';

export type MCPServer = {
  name: string;
  status: MCPServerStatus;
  serverInfo?: {
    name: string;
    version: string;
  };
  error?: string;
};

export type SessionInfo = {
  tools: string[];
  mcpServers: MCPServer[];
  plugins: { name: string; path: string }[];
  skills: string[];
};

// Session info from SDK init message
// Contains MCP servers, plugins, available tools, and skills
// Persisted to localStorage so MCP tools are visible after page refresh
// Updated when a new chat session starts
export const sessionInfoAtom = atomWithStorage<SessionInfo | null>(
  'frink-session-info',
  null,
  undefined,
  { getOnInit: true },
);

// ============================================
// DEV TOOLS UNLOCK (Hidden feature)
// ============================================

// DevTools unlock state (hidden feature - click Beta tab 5 times to enable)
// Persisted per-session only (not in localStorage for security)
export const devToolsUnlockedAtom = atom<boolean>(false);
