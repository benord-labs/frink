// @vitest-environment happy-dom
import { createStore } from 'jotai';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ChatAgentTabs } from '@/lib/agent-chat/agents/agent-rows';
import { newChatTerminalId } from '@/lib/agent-chat/sentinel-ids';
import type { AgentActivity } from '../../../shared/types/wake-hold/agent-activity';
import { appStore } from '../jotai-store';
import { agentActivityAtomFamily } from '../stores/active-transport-registry';
import { cleanupChatScopedState } from './atom-family-factory';
import {
  agentTabToToggle,
  type ChatPanels,
  carryOverChatPanelsAtom,
  chatPanelsAtomFamily,
  openAgentAtom,
  resolveSidePanelTab,
  setTerminalDisplayModeAtom,
  sidePanelAvailability,
  terminalOpenAtomFamily,
  terminalDisplayModeAtom,
  toggleSidePanelTabAtom,
  visibleSidePanelTabs,
} from './side-panel-dock';

const CHAT = 'chat-1';

function freshStore() {
  localStorage.clear();
  const store = createStore();
  store.set(terminalDisplayModeAtom, 'side-peek');
  return store;
}

describe('toggleSidePanelTabAtom', () => {
  let store: ReturnType<typeof createStore>;
  beforeEach(() => {
    store = freshStore();
  });

  it('opens on the tab, switches to another tab, and closes when that tab is showing', () => {
    store.set(toggleSidePanelTabAtom, { chatId: CHAT, tab: 'changes' });
    expect(store.get(chatPanelsAtomFamily(CHAT))).toMatchObject({ open: true, tab: 'changes' });

    store.set(toggleSidePanelTabAtom, { chatId: CHAT, tab: 'browser' });
    expect(store.get(chatPanelsAtomFamily(CHAT))).toMatchObject({ open: true, tab: 'browser' });

    store.set(toggleSidePanelTabAtom, { chatId: CHAT, tab: 'browser' });
    expect(store.get(chatPanelsAtomFamily(CHAT))).toMatchObject({ open: false, tab: 'browser' });
  });

  it('keeps each chat separate', () => {
    store.set(toggleSidePanelTabAtom, { chatId: CHAT, tab: 'changes' });
    expect(store.get(chatPanelsAtomFamily('chat-2')).open).toBe(false);
  });

  it('toggles the drawer, not the side panel, for Terminal in bottom mode', () => {
    store.set(toggleSidePanelTabAtom, { chatId: CHAT, tab: 'changes' });
    store.set(terminalDisplayModeAtom, 'bottom');
    store.set(toggleSidePanelTabAtom, { chatId: CHAT, tab: 'terminal' });
    expect(store.get(chatPanelsAtomFamily(CHAT))).toEqual({
      open: true,
      tab: 'changes',
      drawer: true,
    });
  });
});

describe('terminal display mode', () => {
  it('moves an open side terminal into the drawer and back', () => {
    const store = freshStore();
    store.set(terminalOpenAtomFamily(CHAT), true);

    store.set(setTerminalDisplayModeAtom, { chatId: CHAT, mode: 'bottom' });
    expect(store.get(chatPanelsAtomFamily(CHAT))).toMatchObject({ open: false, drawer: true });
    expect(store.get(terminalOpenAtomFamily(CHAT))).toBe(true);

    store.set(setTerminalDisplayModeAtom, { chatId: CHAT, mode: 'side-peek' });
    expect(store.get(chatPanelsAtomFamily(CHAT))).toEqual({
      open: true,
      tab: 'terminal',
      drawer: false,
    });
  });

  it('leaves another open tab alone when the closed terminal changes mode', () => {
    const store = freshStore();
    store.set(toggleSidePanelTabAtom, { chatId: CHAT, tab: 'changes' });
    store.set(setTerminalDisplayModeAtom, { chatId: CHAT, mode: 'bottom' });
    expect(store.get(chatPanelsAtomFamily(CHAT))).toEqual({
      open: true,
      tab: 'changes',
      drawer: false,
    });
  });

  it('closing the terminal does not close a panel showing another tab', () => {
    const store = freshStore();
    store.set(toggleSidePanelTabAtom, { chatId: CHAT, tab: 'changes' });
    store.set(terminalOpenAtomFamily(CHAT), false);
    expect(store.get(chatPanelsAtomFamily(CHAT)).open).toBe(true);
  });

  it('always uses the drawer for the new-chat pane, even in side mode', () => {
    const store = freshStore();
    const sentinel = newChatTerminalId(1);
    store.set(terminalOpenAtomFamily(sentinel), true);
    expect(store.get(chatPanelsAtomFamily(sentinel))).toMatchObject({ open: false, drawer: true });
  });
});

describe('carryOverChatPanelsAtom', () => {
  it("gives the created chat the new-chat pane's open terminal and forgets the sentinel", () => {
    const store = freshStore();
    const sentinel = newChatTerminalId(0);
    store.set(terminalOpenAtomFamily(sentinel), true);

    store.set(carryOverChatPanelsAtom, { from: sentinel, to: CHAT });

    expect(store.get(terminalOpenAtomFamily(CHAT))).toBe(true);
    expect(store.get(chatPanelsAtomFamily(CHAT))).toMatchObject({ open: true, tab: 'terminal' });
    expect(store.get(terminalOpenAtomFamily(sentinel))).toBe(false);
  });
});

const LIVE = { live: 1, needsYou: false, hint: null };

describe('tab visibility', () => {
  it('hides tabs that cannot work, Terminal in the drawer, and agent tabs with nothing in them', () => {
    const general = sidePanelAvailability(CHAT, false, false, {});
    expect(visibleSidePanelTabs(general, false)).toEqual(['browser']);

    const agentTabs: ChatAgentTabs = { workflows: LIVE };
    const worktree = sidePanelAvailability(CHAT, true, true, agentTabs);
    expect(visibleSidePanelTabs(worktree, false)).toEqual([
      'browser',
      'changes',
      'terminal',
      'workflows',
    ]);
    expect(visibleSidePanelTabs(worktree, true)).toEqual(['browser', 'changes', 'workflows']);
  });

  it('offers no browser before the new-chat pane has a chat', () => {
    expect(sidePanelAvailability(newChatTerminalId(), true, true, {})).toMatchObject({
      browser: false,
      agents: false,
    });
  });

  it('falls back to the first visible tab when the remembered one is hidden', () => {
    expect(resolveSidePanelTab('terminal', ['browser', 'changes'])).toBe('browser');
    expect(resolveSidePanelTab('changes', ['browser', 'changes'])).toBe('changes');
    expect(resolveSidePanelTab('changes', [])).toBeNull();
  });
});

const entry = (extra: Partial<AgentActivity>): AgentActivity => ({
  id: 'x',
  depth: 0,
  kind: 'agent',
  status: 'running',
  title: 'x',
  startedAt: 0,
  lastActivityAt: 0,
  tool: null,
  ...extra,
});

describe('agent tabs', () => {
  it('opens an item in the tab of what started it, and keeps each tab’s open item apart', () => {
    const store = freshStore();
    store.set(agentActivityAtomFamily('sc1'), [
      entry({ id: 'a1' }),
      entry({ id: 'cmd', kind: 'command', parentId: 'a1', depth: 1 }),
      entry({ id: 'wf', kind: 'workflow' }),
      entry({ id: 'm1', kind: 'workflow-agent', parentId: 'wf', depth: 1 }),
    ]);
    const open = (id: string) =>
      store.set(openAgentAtom, { chatId: CHAT, agent: { subChatId: 'sc1', id } });
    // A helper agent's command opens in the Agents tab, beneath that agent.
    open('cmd');
    expect(store.get(chatPanelsAtomFamily(CHAT))).toMatchObject({ open: true, tab: 'agents' });
    open('m1');
    expect(store.get(chatPanelsAtomFamily(CHAT))).toMatchObject({
      tab: 'workflows',
      agentTab: 'workflows',
      opened: { agents: { id: 'cmd' }, workflows: { id: 'm1' } },
    });

    store.set(openAgentAtom, { chatId: CHAT, agent: null, tab: 'agents' });
    expect(store.get(chatPanelsAtomFamily(CHAT)).opened).toMatchObject({
      agents: null,
      workflows: { id: 'm1' },
    });
  });

  it('toggles the agent tab shown last while the chat has it, else the first it has', () => {
    const available = sidePanelAvailability(CHAT, false, false, { agents: LIVE, workflows: LIVE });
    const onlyAgents = sidePanelAvailability(CHAT, false, false, { agents: LIVE });
    const panels: ChatPanels = { open: false, tab: 'browser', drawer: false };
    expect(agentTabToToggle({ ...panels, agentTab: 'workflows' }, available)).toBe('workflows');
    expect(agentTabToToggle({ ...panels, agentTab: 'workflows' }, onlyAgents)).toBe('agents');
    expect(agentTabToToggle(panels, sidePanelAvailability(CHAT, false, false, {}))).toBeNull();
  });
});

describe('chat cleanup', () => {
  it("forgets a deleted chat's panels and keeps the others", () => {
    appStore.set(chatPanelsAtomFamily(CHAT), { open: true, tab: 'changes' });
    appStore.set(chatPanelsAtomFamily('chat-2'), { open: true, tab: 'browser' });
    cleanupChatScopedState(CHAT);
    expect(appStore.get(chatPanelsAtomFamily(CHAT))).toMatchObject({ open: false });
    expect(appStore.get(chatPanelsAtomFamily('chat-2'))).toMatchObject({ open: true });
  });
});
