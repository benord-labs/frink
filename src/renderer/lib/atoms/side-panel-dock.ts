import { atom } from 'jotai';
import { atomFamily, atomWithStorage } from 'jotai/utils';
import {
  AGENT_TABS,
  type AgentTab,
  agentTabOf,
  type ChatAgentTabs,
  isAgentTab,
  type RowKey,
} from '@/lib/agent-chat/agents/agent-rows';
import { isNewChatSentinelId } from '@/lib/agent-chat/sentinel-ids';
import type { ShortcutActionId } from '@/lib/hotkeys';
import { atomWithWindowStorage } from '@/lib/window-storage';
import { LAUNCH_FLAGS } from '../../../shared/launch-flags';
import { appStore } from '../jotai-store';
import { agentActivityAtomFamily } from '../stores/active-transport-registry';
import { registerChatScopedCleanup } from './atom-family-factory';

/** The element right of the main pane that a single chat's side panels render into. */
export const sidePanelDockAtom = atom<HTMLElement | null>(null);

export type SidePanelTab = 'browser' | 'changes' | 'terminal' | AgentTab;
export const SIDE_PANEL_TABS: readonly SidePanelTab[] = [
  'browser',
  'changes',
  'terminal',
  ...AGENT_TABS,
];
/** ⌥⌘A toggles whichever agent tab was shown last, so only Agents names it. */
export const SIDE_PANEL_TAB_SHORTCUTS: Partial<Record<SidePanelTab, ShortcutActionId>> = {
  browser: 'toggle-browser',
  changes: 'open-diff',
  terminal: 'toggle-terminal',
  agents: 'toggle-agents',
};

/** One chat's dock: the side panel and its tab, plus the bottom terminal drawer. */
export type ChatPanels = {
  open: boolean;
  tab: SidePanelTab;
  drawer: boolean;
  /** The item each agent tab has open; null or absent shows its list. */
  opened?: Partial<Record<AgentTab, RowKey | null>>;
  /** The agent tab shown last, which ⌥⌘A opens again. */
  agentTab?: AgentTab;
};
/** Which tabs can work in a chat at all, before the terminal's side/bottom mode is applied. */
export type SidePanelAvailability = Record<SidePanelTab, boolean>;
type TabTarget = { chatId: string; tab: SidePanelTab };

/** The terminal shows as the side panel's Terminal tab, or as a drawer below the chat. */
export type TerminalDisplayMode = 'side-peek' | 'bottom';

/** Per-window: each Electron window picks its own layout. */
export const terminalDisplayModeAtom = atomWithWindowStorage<TerminalDisplayMode>(
  'terminal-display-mode',
  'side-peek',
  { getOnInit: true },
);

const CLOSED_PANELS: ChatPanels = { open: false, tab: 'browser', drawer: false };

const chatPanelsStorageAtom = atomWithWindowStorage<Record<string, ChatPanels>>(
  'agents:chat-panels',
  {},
  { getOnInit: true },
);

/** One saved width for every tab, so switching tabs never resizes the panel. */
export const sidePanelWidthAtom = atomWithStorage<number>('side-panel-width', 640, undefined, {
  getOnInit: true,
});

/** Keyed by chat id, or by the new-chat pane's sentinel id until its chat exists. */
export const chatPanelsAtomFamily = atomFamily((chatId: string) =>
  atom(
    (get) => get(chatPanelsStorageAtom)[chatId] ?? CLOSED_PANELS,
    (get, set, patch: Partial<ChatPanels>) => {
      const all = get(chatPanelsStorageAtom);
      const next = { ...(all[chatId] ?? CLOSED_PANELS), ...patch };
      if (isAgentTab(patch.tab)) next.agentTab = patch.tab;
      set(chatPanelsStorageAtom, { ...all, [chatId]: next });
    },
  ),
);

/** The new-chat pane has no side terminal, so its terminal always lives in the drawer. */
export const terminalInDrawerAtomFamily = atomFamily((chatId: string) =>
  atom((get) => isNewChatSentinelId(chatId) || get(terminalDisplayModeAtom) === 'bottom'),
);

/** The drawer's state in bottom mode, the Terminal tab's otherwise. */
export const terminalOpenAtomFamily = atomFamily((chatId: string) =>
  atom(
    (get) => {
      const panels = get(chatPanelsAtomFamily(chatId));
      if (get(terminalInDrawerAtomFamily(chatId))) return panels.drawer;
      return panels.open && panels.tab === 'terminal';
    },
    (get, set, open: boolean) => {
      const panels = chatPanelsAtomFamily(chatId);
      if (get(terminalInDrawerAtomFamily(chatId))) set(panels, { drawer: open });
      else if (open) set(panels, { open: true, tab: 'terminal' });
      else if (get(panels).tab === 'terminal') set(panels, { open: false });
    },
  ),
);

/** Derived so a chat view re-renders only when its Changes tab opens or closes. */
export const changesTabOpenAtomFamily = atomFamily((chatId: string) =>
  atom((get) => {
    const panels = get(chatPanelsAtomFamily(chatId));
    return panels.open && panels.tab === 'changes';
  }),
);

export const openSidePanelTabAtom = atom(null, (_get, set, { chatId, tab }: TabTarget) => {
  if (tab === 'terminal') set(terminalOpenAtomFamily(chatId), true);
  else set(chatPanelsAtomFamily(chatId), { open: true, tab });
});

type OpenAgent = { chatId: string; agent: RowKey | null; tab?: AgentTab };

/** Opens an item in the agent tab of the item at the top of what started it, or `tab`'s list. */
export const openAgentAtom = atom(
  null,
  (get, set, { chatId, agent, tab = 'agents' }: OpenAgent) => {
    const entries = agent ? get(agentActivityAtomFamily(agent.subChatId)) : null;
    const target = (agent && agentTabOf(entries ?? [], agent.id)) ?? tab;
    const { opened } = get(chatPanelsAtomFamily(chatId));
    set(chatPanelsAtomFamily(chatId), {
      open: true,
      tab: target,
      opened: { ...opened, [target]: agent },
    });
  },
);

/** Opens the panel on `tab`, or closes it when `tab` is already showing. */
export const toggleSidePanelTabAtom = atom(null, (get, set, { chatId, tab }: TabTarget) => {
  if (tab === 'terminal') {
    set(terminalOpenAtomFamily(chatId), !get(terminalOpenAtomFamily(chatId)));
    return;
  }
  const panels = get(chatPanelsAtomFamily(chatId));
  if (panels.open && panels.tab === tab) set(chatPanelsAtomFamily(chatId), { open: false });
  else set(openSidePanelTabAtom, { chatId, tab });
});

/** Moves the terminal between the side panel and the drawer; an open terminal stays open. */
export const setTerminalDisplayModeAtom = atom(
  null,
  (get, set, { chatId, mode }: { chatId: string; mode: TerminalDisplayMode }) => {
    const wasOpen = get(terminalOpenAtomFamily(chatId));
    if (wasOpen) set(terminalOpenAtomFamily(chatId), false);
    set(terminalDisplayModeAtom, mode);
    if (wasOpen) set(terminalOpenAtomFamily(chatId), true);
  },
);

export const removeChatPanelsAtom = atom(null, (get, set, chatId: string) => {
  const { [chatId]: _, ...rest } = get(chatPanelsStorageAtom);
  set(chatPanelsStorageAtom, rest);
});
registerChatScopedCleanup((chatId) => appStore.set(removeChatPanelsAtom, chatId));

/** Hands the new-chat pane's panels to the chat its first message created. */
export const carryOverChatPanelsAtom = atom(
  null,
  (get, set, { from, to }: { from: string; to: string }) => {
    const { open, tab } = get(chatPanelsAtomFamily(from));
    set(chatPanelsAtomFamily(to), { open, tab });
    if (get(terminalOpenAtomFamily(from))) set(terminalOpenAtomFamily(to), true);
    set(removeChatPanelsAtom, from);
  },
);

/** Changes needs a worktree, Terminal a working folder, Browser a saved chat, and each agent tab
 * an item of its own in the chat's record. */
export function sidePanelAvailability(
  chatId: string,
  canOpenChanges: boolean,
  canOpenTerminal: boolean,
  agentTabs: ChatAgentTabs,
): SidePanelAvailability {
  return {
    browser: LAUNCH_FLAGS.inAppBrowser && !isNewChatSentinelId(chatId),
    changes: canOpenChanges,
    terminal: canOpenTerminal,
    agents: agentTabs.agents !== undefined,
    workflows: agentTabs.workflows !== undefined,
    commands: agentTabs.commands !== undefined,
  };
}

/** The agent tab ⌥⌘A toggles: the one shown last while the chat has it, else the first it has. */
export function agentTabToToggle(
  panels: ChatPanels,
  available: SidePanelAvailability,
): AgentTab | null {
  const last = panels.agentTab;
  if (last && available[last]) return last;
  return AGENT_TABS.find((tab) => available[tab]) ?? null;
}

/** The strip's tabs: the available ones, minus Terminal while it lives in the drawer. */
export function visibleSidePanelTabs(
  available: SidePanelAvailability,
  terminalInDrawer: boolean,
): SidePanelTab[] {
  return SIDE_PANEL_TABS.filter(
    (tab) => available[tab] && !(tab === 'terminal' && terminalInDrawer),
  );
}

/** The remembered tab when it is visible, else the first visible one; null when none can show. */
export function resolveSidePanelTab(
  tab: SidePanelTab,
  visible: readonly SidePanelTab[],
): SidePanelTab | null {
  return visible.includes(tab) ? tab : (visible[0] ?? null);
}
