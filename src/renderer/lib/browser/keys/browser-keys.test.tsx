// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrowserShortcutEvent } from '../../../../shared/types/browser';
import { useAgentsHotkeys } from '@/features/agents/lib/agents-hotkeys-manager';
import { BrowserPanelFrame } from '@/features/browser/BrowserPanelFrame';
import { type BrowserShortcutBridge, useBrowserShortcutBridge } from '../browser-shortcuts';
import { browserKeyLabel, useBrowserKeys } from './browser-keys';

let pressInPage: (event: BrowserShortcutEvent) => void = () => undefined;
const bridge: BrowserShortcutBridge = {
  setShortcuts: vi.fn(),
  onShortcut: (callback) => {
    pressInPage = callback;
    return () => undefined;
  },
};

type Spies = { onKey: (command: string) => void; addEmptyPane: () => void };

function App({ onKey, addEmptyPane, isOpen }: Spies & { isOpen: boolean }) {
  useAgentsHotkeys({ addEmptyPane });
  return (
    <>
      <textarea aria-label="Message" />
      <div className="xterm">
        <textarea aria-label="Terminal" />
      </div>
      {isOpen && <Panel onKey={onKey} />}
    </>
  );
}

function Panel({ onKey }: Pick<Spies, 'onKey'>) {
  useBrowserShortcutBridge(bridge);
  useBrowserKeys('c1', true, onKey);
  return (
    <BrowserPanelFrame chatId="c1" fullScreen={false} escapeBlocked={false} onExit={vi.fn()}>
      <input aria-label="Address" />
    </BrowserPanelFrame>
  );
}

function setup() {
  const spies = { onKey: vi.fn(), addEmptyPane: vi.fn() };
  // The browser opens after Frink listens for its own keys, so it hears each key second.
  const { rerender } = render(<App {...spies} isOpen={false} />);
  rerender(<App {...spies} isOpen />);
  return spies;
}

/** What each platform's keyboard sends for the browser's keys. */
function chordsOn(mac: boolean) {
  const main = { metaKey: mac, ctrlKey: !mac };
  const tab = { key: 'Tab', code: 'Tab', ctrlKey: true };
  const back = mac ? { key: '[', code: 'BracketLeft' } : { key: 'ArrowLeft', code: 'ArrowLeft' };
  const on = mac ? { key: ']', code: 'BracketRight' } : { key: 'ArrowRight', code: 'ArrowRight' };
  const beside = mac ? { metaKey: true } : { altKey: true };
  return [
    ['new-page', { key: 't', code: 'KeyT', ...main }],
    ['close-page', { key: 'w', code: 'KeyW', ...main }],
    ['reopen-page', { key: 'T', code: 'KeyT', shiftKey: true, ...main }],
    ['next-page', tab],
    ['previous-page', { ...tab, shiftKey: true }],
    ['back', { ...back, ...beside }],
    ['forward', { ...on, ...beside }],
    ['find', { key: 'f', code: 'KeyF', ...main }],
  ] as const;
}

describe.each(['darwin', 'win32', 'linux'])("the browser's keys on %s", (platform) => {
  const chords = chordsOn(platform === 'darwin');
  const [, reopen] = chords[2];
  beforeEach(() => void Object.assign(window, { desktopApi: { platform } }));
  afterEach(() => {
    cleanup();
    Object.assign(window, { desktopApi: undefined });
  });

  it("are the browser's in its own controls, and not in the message box or a terminal", async () => {
    const { onKey, addEmptyPane } = setup();
    for (const [, chord] of chords) fireEvent.keyDown(screen.getByLabelText('Address'), chord);
    const commands = chords.map(([command]) => command);
    expect(onKey.mock.calls.flat()).toEqual(commands);
    await Promise.resolve();
    expect(addEmptyPane).not.toHaveBeenCalled();
    for (const field of ['Message', 'Terminal']) {
      for (const [, chord] of chords) fireEvent.keyDown(screen.getByLabelText(field), chord);
    }
    expect(onKey).toHaveBeenCalledTimes(commands.length);
    fireEvent.keyDown(document.body, reopen);
    await waitFor(() => expect(addEmptyPane).toHaveBeenCalled());
  });

  it('pressed in the page reach its panel, which then holds the keyboard for the next press', () => {
    const { onKey, addEmptyPane } = setup();
    screen.getByLabelText('Message').focus();
    const { key, code, metaKey, ctrlKey } = reopen;
    const held = { alt: false, control: ctrlKey, meta: metaKey, shift: true };
    pressInPage({ chatId: 'c1', key, code, ...held, repeat: false });
    expect(onKey).toHaveBeenCalledOnce();
    fireEvent.keyDown(document.activeElement ?? document.body, reopen);
    expect(onKey).toHaveBeenCalledTimes(2);
    // Held down it stays the browser's, but acts once.
    pressInPage({ chatId: 'c1', key, code, ...held, repeat: true });
    fireEvent.keyDown(document.activeElement ?? document.body, { ...reopen, repeat: true });
    expect(onKey).toHaveBeenCalledTimes(2);
    expect(addEmptyPane).not.toHaveBeenCalled();
  });

  it('reach Frink from a page that has no tabs, such as an added app', async () => {
    const { onKey, addEmptyPane } = setup();
    const { key, code, metaKey, ctrlKey } = reopen;
    const held = { alt: false, control: ctrlKey, meta: metaKey, shift: true, repeat: false };
    pressInPage({ chatId: 'app:notes', key, code, ...held });
    await waitFor(() => expect(addEmptyPane).toHaveBeenCalledOnce());
    expect(onKey).not.toHaveBeenCalled();
  });

  it('are written the way the platform writes them', () => {
    const mac = platform === 'darwin';
    expect(browserKeyLabel('reopen-page')).toBe(mac ? '⌘⇧T' : 'Ctrl+Shift+T');
    expect(browserKeyLabel('back')).toBe(mac ? '⌘[' : 'Alt+←');
  });
});
