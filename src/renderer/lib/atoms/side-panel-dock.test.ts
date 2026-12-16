// @vitest-environment happy-dom
import { createStore } from 'jotai';
import { beforeEach, describe, expect, it } from 'vitest';
import { newChatTerminalId } from '@/lib/agent-chat/sentinel-ids';
import { appStore } from '../jotai-store';
import { cleanupChatScopedState } from './atom-family-factory';
import {
  carryOverChatPanelsAtom,
  chatPanelsAtomFamily,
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

describe('tab visibility', () => {
  it('hides tabs that cannot work and Terminal while it lives in the drawer', () => {
    const general = sidePanelAvailability(CHAT, false, false);
    expect(visibleSidePanelTabs(general, false)).toEqual(['browser', 'agents']);

    const worktree = sidePanelAvailability(CHAT, true, true);
    expect(visibleSidePanelTabs(worktree, false)).toEqual([
      'browser',
      'changes',
      'terminal',
      'agents',
    ]);
    expect(visibleSidePanelTabs(worktree, true)).toEqual(['browser', 'changes', 'agents']);
  });

  it('offers no browser or agents before the new-chat pane has a chat', () => {
    expect(sidePanelAvailability(newChatTerminalId(), true, true)).toMatchObject({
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

describe('chat cleanup', () => {
  it("forgets a deleted chat's panels and keeps the others", () => {
    appStore.set(chatPanelsAtomFamily(CHAT), { open: true, tab: 'changes' });
    appStore.set(chatPanelsAtomFamily('chat-2'), { open: true, tab: 'browser' });
    cleanupChatScopedState(CHAT);
    expect(appStore.get(chatPanelsAtomFamily(CHAT))).toMatchObject({ open: false });
    expect(appStore.get(chatPanelsAtomFamily('chat-2'))).toMatchObject({ open: true });
  });
});
