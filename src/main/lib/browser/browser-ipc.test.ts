import { EventEmitter } from 'node:events';
import type { BrowserWindow, Input, WebContents } from 'electron';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BROWSER_CHANNELS, type ViewRect } from '../../../shared/types/browser';
import {
  installGuestInput,
  matchesForwardedChord,
  parseForwardedChords,
  presentToSession,
  setForwardedShortcuts,
} from './browser-ipc';
import { stub } from './test-stub';
import type { BrowserRegistry, BrowserSession } from './types';

type KeyInput = Pick<
  Input,
  'type' | 'key' | 'code' | 'meta' | 'control' | 'alt' | 'shift' | 'isAutoRepeat'
>;

function key(overrides: Partial<KeyInput>): KeyInput {
  return {
    type: 'keyDown',
    key: 'b',
    code: 'KeyB',
    meta: false,
    control: false,
    alt: false,
    shift: false,
    isAutoRepeat: false,
    ...overrides,
  };
}

function guestHarness(chatId = 'chat-a') {
  const guest = new EventEmitter();
  const host = { isDestroyed: () => false, webContents: { focus: vi.fn(), send: vi.fn() } };
  // SAFETY: installGuestInput only subscribes to events on the guest.
  const wc = guest as WebContents;
  const hostWindow = stub<BrowserWindow>({
    isDestroyed: host.isDestroyed,
    webContents: stub<WebContents>(host.webContents),
  });
  installGuestInput(wc, chatId, () => hostWindow);
  const press = (input: KeyInput) => {
    const event = { preventDefault: vi.fn() };
    guest.emit('before-input-event', event, input);
    return event.preventDefault.mock.calls.length > 0;
  };
  return { host, press };
}

/** The modifier the registry's `cmd` stands for on each platform. */
const PRIMARY_HELD: Array<[NodeJS.Platform, Partial<KeyInput>]> = [
  ['darwin', { meta: true }],
  ['win32', { control: true }],
  ['linux', { control: true }],
];

afterEach(() => {
  setForwardedShortcuts({ hotkeys: [], browserHotkeys: [] });
});

describe('forwarded app shortcuts', () => {
  it('keeps only Cmd/Ctrl chords, so plain keys like Escape stay with the page', () => {
    const hotkeys = ['cmd+alt+b', 'Escape', 'shift+?', 'ctrl+shift+k'];
    expect(parseForwardedChords(hotkeys, 'darwin')).toEqual([
      { key: 'b', meta: true, control: false, alt: true, shift: false },
      { key: 'k', meta: false, control: true, alt: false, shift: true },
    ]);
  });

  it("reads the registry's cmd as Cmd on macOS and as Ctrl on Windows and Linux", () => {
    for (const [platform, held] of PRIMARY_HELD) {
      const [cmdB] = parseForwardedChords(['cmd+b'], platform);
      expect(matchesForwardedChord(key(held), cmdB, platform), platform).toBe(true);
      const other = platform === 'darwin' ? { control: true } : { meta: true };
      expect(matchesForwardedChord(key(other), cmdB, platform), platform).toBe(false);
    }
  });

  it('matches arrow chords on every platform', () => {
    for (const [platform, primary] of PRIMARY_HELD) {
      const [next, previous] = parseForwardedChords(['cmd+alt+right', 'cmd+alt+up'], platform);
      const right = key({ key: 'ArrowRight', code: 'ArrowRight', alt: true, ...primary });
      expect(matchesForwardedChord(right, next, platform), platform).toBe(true);
      expect(matchesForwardedChord(right, previous, platform), platform).toBe(false);
      const up = key({ key: 'ArrowUp', code: 'ArrowUp', alt: true, ...primary });
      expect(matchesForwardedChord(up, previous, platform), platform).toBe(true);
    }
  });

  it('matches Option-modified and shifted keys by their physical key', () => {
    const [cmdAltB, cmdPlus, cmdOne] = parseForwardedChords(
      ['cmd+alt+b', 'cmd+plus', 'cmd+1'],
      'darwin',
    );
    expect(matchesForwardedChord(key({ key: '∫', meta: true, alt: true }), cmdAltB)).toBe(true);
    expect(matchesForwardedChord(key({ key: '∫', meta: true }), cmdAltB)).toBe(false);
    expect(matchesForwardedChord(key({ key: '=', code: 'Equal', meta: true }), cmdPlus)).toBe(true);
    expect(matchesForwardedChord(key({ key: '!', code: 'Digit1', meta: true }), cmdOne)).toBe(true);
    const numpadPlus = key({ key: '+', code: 'NumpadAdd', meta: true });
    expect(matchesForwardedChord(numpadPlus, cmdPlus)).toBe(true);
  });

  it('leaves a typed letter or digit to its own chord, whatever physical key it sits on', () => {
    for (const [platform, primary] of PRIMARY_HELD) {
      const [closeTab, one] = parseForwardedChords(['cmd+w', 'cmd+1'], platform);
      // AZERTY: Z sits on physical KeyW, so Cmd/Ctrl+Z is the page's undo, not the app's close.
      const undo = key({ key: 'z', code: 'KeyW', ...primary });
      expect(matchesForwardedChord(undo, closeTab, platform), platform).toBe(false);
      expect(
        matchesForwardedChord(key({ key: 'w', code: 'KeyZ', ...primary }), closeTab, platform),
      ).toBe(true);
      // AZERTY's unshifted Digit1 types "&": a symbol, so the physical key decides.
      const ampersand = key({ key: '&', code: 'Digit1', ...primary });
      expect(matchesForwardedChord(ampersand, one, platform), platform).toBe(true);
      expect(
        matchesForwardedChord(key({ key: '2', code: 'Digit1', ...primary }), one, platform),
      ).toBe(false);
    }
    // macOS Option turns Cmd+Option+W into "∑": still the chord on its physical key.
    const [optionClose] = parseForwardedChords(['cmd+alt+w'], 'darwin');
    const sigma = key({ key: '∑', code: 'KeyW', meta: true, alt: true });
    expect(matchesForwardedChord(sigma, optionClose, 'darwin')).toBe(true);
    const optionUndo = key({ key: 'z', code: 'KeyW', meta: true, alt: true });
    expect(matchesForwardedChord(optionUndo, optionClose, 'darwin')).toBe(false);
  });

  it('leaves text typed with AltGr, reported as Ctrl+Alt on Windows and Linux, with the page', () => {
    const [ctrlAlt0, ctrlAltB] = parseForwardedChords(['ctrl+alt+0', 'ctrl+alt+b']);
    const altGr0 = key({ key: '}', code: 'Digit0', control: true, alt: true });
    for (const platform of ['win32', 'linux'] as const) {
      expect(matchesForwardedChord(altGr0, ctrlAlt0, platform), platform).toBe(false);
      const altGrB = key({ key: '{', control: true, alt: true });
      expect(matchesForwardedChord(altGrB, ctrlAltB, platform), platform).toBe(false);
      const ctrlAltBPressed = key({ key: 'b', control: true, alt: true });
      expect(matchesForwardedChord(ctrlAltBPressed, ctrlAltB, platform), platform).toBe(true);
    }
    // macOS has no AltGr: Ctrl+Option+0 typing "}" is still the chord on its physical key.
    expect(matchesForwardedChord(altGr0, ctrlAlt0, 'darwin')).toBe(true);
  });

  it('reads a hotkey whose key is a literal "+", like the plus alias', () => {
    for (const [platform, primary] of PRIMARY_HELD) {
      const [literal, alias] = parseForwardedChords(['cmd++', 'cmd+plus'], platform);
      expect(literal, platform).toEqual(alias);
      const plus = key({ key: '+', code: 'Equal', ...primary });
      expect(matchesForwardedChord(plus, literal, platform), platform).toBe(true);
    }
  });

  it('takes a registered chord from the page, hands focus back and sends it to the app', () => {
    const { host, press } = guestHarness();
    setForwardedShortcuts({ hotkeys: ['cmd+alt+b'], browserHotkeys: [] }, 'darwin');

    expect(press(key({ meta: true, alt: true }))).toBe(true);
    expect(host.webContents.focus).toHaveBeenCalled();
    expect(host.webContents.send).toHaveBeenCalledWith(BROWSER_CHANNELS.shortcut, {
      chatId: 'chat-a',
      key: 'b',
      code: 'KeyB',
      alt: true,
      control: false,
      meta: true,
      shift: false,
      repeat: false,
    });

    expect(press(key({ meta: true }))).toBe(false);
    expect(press(key({ type: 'keyUp', meta: true, alt: true }))).toBe(false);
  });

  it("takes a browser's own keys from a chat's page, and leaves them to an added app", () => {
    const request = {
      hotkeys: ['cmd+n'],
      browserHotkeys: ['ctrl+tab', 'ctrl+shift+tab', 'alt+arrowleft', 'ctrl+w'],
    };
    setForwardedShortcuts(request, 'win32');
    const tab = { key: 'Tab', code: 'Tab', control: true };
    const keys = [
      key(tab),
      key({ ...tab, shift: true }),
      key({ key: 'ArrowLeft', code: 'ArrowLeft', alt: true }),
      key({ key: 'w', code: 'KeyW', control: true }),
    ];
    const newChat = key({ key: 'n', code: 'KeyN', control: true });
    const chat = guestHarness();
    expect(keys.map(chat.press)).toEqual([true, true, true, true]);
    chat.press(key({ ...tab, isAutoRepeat: true }));
    expect(chat.host.webContents.send.mock.lastCall?.[1]).toMatchObject({ repeat: true });
    for (const appPage of ['app:notes', 'app-links:notes']) {
      const app = guestHarness(appPage);
      expect(keys.map(app.press)).toEqual([false, false, false, false]);
      expect(app.press(newChat)).toBe(true);
    }
  });

  it('leaves the arrow keys, Enter and Esc with a page that is not picking', () => {
    const { press } = guestHarness();
    for (const name of ['ArrowUp', 'ArrowDown', 'Enter', 'Escape']) {
      expect(press(key({ key: name, code: name }))).toBe(false);
    }
  });
});

describe('presentToSession', () => {
  function registryHarness() {
    const presents: Array<{ bounds: ViewRect | null; epoch: number }> = [];
    const session = {
      present: (bounds: ViewRect | null, _zoom: number, epoch: number) =>
        presents.push({ bounds, epoch }),
    };
    let resolveSession: (value: BrowserSession) => void = () => {};
    const ensureSession = vi.fn(
      () =>
        new Promise<BrowserSession>((resolve) => {
          resolveSession = resolve;
        }),
    );
    // presentToSession only calls getSession, ensureSession and session.present.
    const registry = stub<BrowserRegistry>({ getSession: () => null, ensureSession });
    const finish = () => resolveSession(stub<BrowserSession>(session));
    return { registry, ensureSession, presents, finish };
  }

  it('creates the session on the first show and applies only the latest request', async () => {
    const h = registryHarness();
    const bounds = { x: 0, y: 0, width: 300, height: 200 };
    presentToSession(h.registry, { chatId: 'chat-a', bounds, epoch: 1 }, 1);
    presentToSession(h.registry, { chatId: 'chat-a', bounds: null, epoch: 2 }, 1);
    expect(h.ensureSession).toHaveBeenCalledTimes(1);

    h.finish();
    await Promise.resolve();
    expect(h.presents).toEqual([{ bounds: null, epoch: 2 }]);
  });

  it('does not create a session just to hide it', () => {
    const h = registryHarness();
    presentToSession(h.registry, { chatId: 'chat-b', bounds: null, epoch: 1 }, 1);
    expect(h.ensureSession).not.toHaveBeenCalled();
  });
});
