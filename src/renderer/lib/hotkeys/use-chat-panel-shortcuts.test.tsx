// @vitest-environment happy-dom
import { cleanup, renderHook } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { customHotkeysAtom } from '@/lib/atoms';
import { chatPanelsAtomFamily, type SidePanelAvailability } from '@/lib/atoms/side-panel-dock';
import { takeAddressFocusRequest } from '@/lib/browser/browser-shortcuts';
import type { CustomHotkeysConfig } from './types';
import { matchChatPanelShortcut, useChatPanelShortcuts } from './use-chat-panel-shortcuts';

const NO_CUSTOM: CustomHotkeysConfig = { version: 1, bindings: {} };
const ALL: SidePanelAvailability = {
  browser: true,
  changes: true,
  terminal: true,
  agents: true,
  workflows: true,
  commands: true,
};

type Chord = { key: string; code: string; meta?: boolean; ctrl?: boolean; alt?: boolean };

function keyEvent({ key, code, meta = false, ctrl = false, alt = false }: Chord) {
  return new KeyboardEvent('keydown', {
    key,
    code,
    metaKey: meta,
    ctrlKey: ctrl,
    altKey: alt,
    bubbles: true,
    cancelable: true,
  });
}

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe('matchChatPanelShortcut', () => {
  it('maps the default chords on macOS, including Option-modified keys', () => {
    expect(
      matchChatPanelShortcut(keyEvent({ key: 'd', code: 'KeyD', meta: true }), NO_CUSTOM, true),
    ).toBe('changes');
    expect(
      matchChatPanelShortcut(
        keyEvent({ key: '∫', code: 'KeyB', meta: true, alt: true }),
        NO_CUSTOM,
        true,
      ),
    ).toBe('browser');
  });

  // A plain object: happy-dom reports any Alt press as AltGraph, which real Chromium does not.
  it('uses Ctrl+Alt+B off macOS, but never for AltGr, and leaves the terminal its own Ctrl+D', () => {
    const ctrlAltB = (altGraph: boolean) => ({
      key: 'b',
      code: 'KeyB',
      ctrlKey: true,
      altKey: true,
      metaKey: false,
      shiftKey: false,
      target: null,
      getModifierState: (modifier: string) => altGraph && modifier === 'AltGraph',
    });
    expect(matchChatPanelShortcut(ctrlAltB(false), NO_CUSTOM, false)).toBe('browser');
    expect(matchChatPanelShortcut(ctrlAltB(true), NO_CUSTOM, false)).toBeNull();

    const xterm = document.createElement('div');
    xterm.className = 'xterm';
    const input = xterm.appendChild(document.createElement('textarea'));
    document.body.appendChild(xterm);
    const ctrlD = keyEvent({ key: 'd', code: 'KeyD', ctrl: true });
    input.dispatchEvent(ctrlD);
    expect(matchChatPanelShortcut(ctrlD, NO_CUSTOM, false)).toBeNull();
    xterm.remove();
  });

  it('follows a custom binding for the Changes tab', () => {
    const config: CustomHotkeysConfig = { version: 1, bindings: { 'open-diff': 'cmd+shift+d' } };
    expect(
      matchChatPanelShortcut(keyEvent({ key: 'd', code: 'KeyD', meta: true }), config, true),
    ).toBeNull();
  });
});

describe('useChatPanelShortcuts', () => {
  function mount(isActivePane: boolean, available = ALL) {
    const store = createStore();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <Provider store={store}>{children}</Provider>
    );
    renderHook(() => useChatPanelShortcuts('chat-1', isActivePane, available), { wrapper });
    return store;
  }

  // Two split panes both mount the hook (the test platform is not macOS, so Ctrl is primary).
  it('ignores the shortcut in an inactive pane', () => {
    const store = mount(false);
    window.dispatchEvent(keyEvent({ key: 'd', code: 'KeyD', ctrl: true }));
    expect(store.get(chatPanelsAtomFamily('chat-1')).open).toBe(false);
  });

  it('toggles the Changes tab in the active pane, and not when the chat has no changes view', () => {
    const store = mount(true);
    const event = keyEvent({ key: 'd', code: 'KeyD', ctrl: true });
    window.dispatchEvent(event);
    expect(store.get(chatPanelsAtomFamily('chat-1'))).toMatchObject({ open: true, tab: 'changes' });
    expect(event.defaultPrevented).toBe(true);

    cleanup();
    localStorage.clear();
    const general = mount(true, { ...ALL, changes: false });
    window.dispatchEvent(keyEvent({ key: 'd', code: 'KeyD', ctrl: true }));
    expect(general.get(chatPanelsAtomFamily('chat-1')).open).toBe(false);
  });

  it('toggles the agent tab shown last, else the first the chat has, and says when it has none', () => {
    const store = mount(true, { ...ALL, agents: false });
    // Without Alt: happy-dom reports every Alt press as AltGraph, which the matcher refuses.
    store.set(customHotkeysAtom, { version: 1, bindings: { 'toggle-agents': 'cmd+shift+a' } });
    const press = () =>
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'A', code: 'KeyA', ctrlKey: true, shiftKey: true }),
      );
    press();
    expect(store.get(chatPanelsAtomFamily('chat-1'))).toMatchObject({
      open: true,
      tab: 'workflows',
    });
    store.set(chatPanelsAtomFamily('chat-1'), { tab: 'commands' });
    store.set(chatPanelsAtomFamily('chat-1'), { tab: 'browser' });
    press();
    expect(store.get(chatPanelsAtomFamily('chat-1'))).toMatchObject({
      open: true,
      tab: 'commands',
    });

    cleanup();
    localStorage.clear();
    const none = mount(true, { ...ALL, agents: false, workflows: false, commands: false });
    none.set(customHotkeysAtom, { version: 1, bindings: { 'toggle-agents': 'cmd+shift+a' } });
    press();
    expect(none.get(chatPanelsAtomFamily('chat-1')).open).toBe(false);
    expect(document.querySelector('[role="status"]')?.textContent).toBe(
      'No agents, workflows or commands yet',
    );
  });

  it('asks the Browser tab for its address field only when the shortcut opens the tab', () => {
    const store = mount(true);
    // Without Alt: happy-dom reports every Alt press as AltGraph, which the matcher refuses.
    store.set(customHotkeysAtom, { version: 1, bindings: { 'toggle-browser': 'cmd+shift+b' } });
    const browserKey = () =>
      new KeyboardEvent('keydown', { key: 'B', code: 'KeyB', ctrlKey: true, shiftKey: true });
    window.dispatchEvent(browserKey());
    expect(store.get(chatPanelsAtomFamily('chat-1'))).toMatchObject({ open: true, tab: 'browser' });
    expect(takeAddressFocusRequest('chat-1')).toBe(true);
    window.dispatchEvent(browserKey());
    expect(store.get(chatPanelsAtomFamily('chat-1')).open).toBe(false);
    expect(takeAddressFocusRequest('chat-1')).toBe(false);
  });
});
