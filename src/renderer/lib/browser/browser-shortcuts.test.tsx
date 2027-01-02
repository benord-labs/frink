// @vitest-environment happy-dom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BrowserShortcutEvent, BrowserShortcutsRequest } from '../../../shared/types/browser';
import { isMacOS } from '../utils/platform';
import {
  type BrowserShortcutBridge,
  forwardedHotkeys,
  useBrowserPanelCommands,
  useBrowserShortcutBridge,
} from './browser-shortcuts';

function fakeBridge() {
  const sent: BrowserShortcutsRequest[] = [];
  let deliver: ((event: BrowserShortcutEvent) => void) | null = null;
  const bridge: BrowserShortcutBridge = {
    setShortcuts: (request) => {
      sent.push(request);
    },
    onShortcut: (callback) => {
      deliver = callback;
      return () => {
        deliver = null;
      };
    },
  };
  return { bridge, sent, press: (event: BrowserShortcutEvent) => deliver?.(event) };
}

/** Cmd on macOS, Ctrl elsewhere, as main forwards it. */
function primaryChord(chatId: string, key: string): BrowserShortcutEvent {
  const mac = isMacOS();
  const code = `Key${key.toUpperCase()}`;
  return { chatId, key, code, alt: false, control: !mac, meta: mac, shift: false, repeat: false };
}

afterEach(cleanup);

describe('forwardedHotkeys', () => {
  it('sends custom bindings and the panel keys in the platform spelling', () => {
    const config = { version: 1 as const, bindings: { 'toggle-browser': 'cmd+shift+y' } };
    const hotkeys = forwardedHotkeys(config, false);
    expect(hotkeys).toContain('ctrl+shift+y');
    expect(hotkeys).not.toContain('ctrl+alt+b');
    expect(hotkeys).toEqual(expect.arrayContaining(['ctrl+l', 'ctrl+r']));
    expect(hotkeys).not.toContain('escape');
    expect(new Set(hotkeys).size).toBe(hotkeys.length);
  });

  it("leaves a page's editing keys (undo, bold, plain-text paste) with the page", () => {
    const config = {
      version: 1 as const,
      bindings: { 'toggle-browser': 'cmd+z', 'toggle-sidebar': 'cmd+shift+v' },
    };
    for (const isMac of [true, false]) {
      const hotkeys = forwardedHotkeys(config, isMac);
      expect(hotkeys).not.toEqual(expect.arrayContaining([isMac ? 'cmd+z' : 'ctrl+z']));
      const editing = /^(cmd|ctrl)\+([abcivuxyz]|shift\+[vz])$/;
      expect(hotkeys.filter((hotkey) => editing.test(hotkey))).toEqual([]);
    }
  });
});

describe('useBrowserShortcutBridge', () => {
  it('tells main the chords on mount', () => {
    const { bridge, sent } = fakeBridge();
    renderHook(() => useBrowserShortcutBridge(bridge));
    expect(sent).toHaveLength(1);
    const back = isMacOS() ? 'cmd+[' : 'alt+arrowleft';
    expect(sent[0]?.browserHotkeys).toEqual(expect.arrayContaining(['ctrl+tab', back]));
    expect(sent[0]?.hotkeys).toEqual(expect.arrayContaining([isMacOS() ? 'cmd+l' : 'ctrl+l']));
  });

  it("routes Cmd/Ctrl+L from a page to that chat's panel only", () => {
    const { bridge, press } = fakeBridge();
    const mine = vi.fn();
    const other = vi.fn();
    renderHook(() => {
      useBrowserShortcutBridge(bridge);
      useBrowserPanelCommands('chat-a', false, mine);
      useBrowserPanelCommands('chat-b', false, other);
    });
    press(primaryChord('chat-a', 'l'));
    expect(mine).toHaveBeenCalledWith('focus-address');
    expect(other).not.toHaveBeenCalled();
  });

  it('zooms the page for Cmd/Ctrl +, - and 0 pressed inside it, but not in the app', () => {
    const { bridge, press } = fakeBridge();
    const panel = vi.fn();
    const app = vi.fn();
    window.addEventListener('keydown', app);
    renderHook(() => {
      useBrowserShortcutBridge(bridge);
      useBrowserPanelCommands('chat-a', true, panel);
    });
    press({ ...primaryChord('chat-a', '='), code: 'Equal' });
    press({ ...primaryChord('chat-a', '0'), code: 'Digit0' });
    expect(panel.mock.calls).toEqual([['zoom-in'], ['zoom-reset']]);
    expect(app).not.toHaveBeenCalled();
    const mac = isMacOS();
    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: '=', code: 'Equal', metaKey: mac, ctrlKey: !mac }),
    );
    window.removeEventListener('keydown', app);
    expect(panel).toHaveBeenCalledTimes(2);
    expect(app).toHaveBeenCalledTimes(1);
  });

  it("replays any other chord into the app's own key handling", () => {
    const { bridge, press } = fakeBridge();
    const seen = vi.fn();
    window.addEventListener('keydown', seen, true);
    renderHook(() => useBrowserShortcutBridge(bridge));
    press(primaryChord('chat-a', 'k'));
    window.removeEventListener('keydown', seen, true);
    expect(seen).toHaveBeenCalledTimes(1);
    const event: KeyboardEvent = seen.mock.calls[0]?.[0];
    expect({ key: event.key, meta: event.metaKey, ctrl: event.ctrlKey }).toEqual({
      key: 'k',
      meta: isMacOS(),
      ctrl: !isMacOS(),
    });
  });
});
