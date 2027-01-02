import { useAtomValue } from 'jotai';
import { useEffect, useRef } from 'react';
import type {
  BrowserBridgeApi,
  BrowserShortcutEvent,
  BrowserZoomStep,
} from '../../../shared/types/browser';
import { customHotkeysAtom } from '../atoms';
import { type HotkeyEventLike, matchesHotkey } from '../hotkeys/match-hotkey';
import { toPlatformHotkey } from '../hotkeys/platform-hotkey';
import { ALL_SHORTCUT_ACTIONS, getResolvedHotkey } from '../hotkeys/shortcut-registry';
import type { CustomHotkeysConfig } from '../hotkeys/types';
import { isMacOS } from '../utils/platform';
import type { BrowserActions } from './browser-actions';
import { browserKeyChords, runBrowserKey } from './keys/browser-keys';

export type BrowserShortcutBridge = Pick<BrowserBridgeApi, 'setShortcuts' | 'onShortcut'>;

/** Browser-style keys the panel itself answers: Cmd/Ctrl+L, Cmd/Ctrl+R and page zoom. */
export type BrowserPanelCommand =
  | 'focus-address'
  | 'reload'
  | 'zoom-in'
  | 'zoom-out'
  | 'zoom-reset';

const ZOOM_STEPS: Record<
  Exclude<BrowserPanelCommand, 'focus-address' | 'reload'>,
  BrowserZoomStep
> = { 'zoom-in': 'in', 'zoom-out': 'out', 'zoom-reset': 'reset' };

/** Runs a panel key that acts on the page itself, for any panel that shows one. */
export function runPageCommand(
  command: Exclude<BrowserPanelCommand, 'focus-address'>,
  pageId: string,
  actions: Pick<BrowserActions, 'reload' | 'zoom'>,
): void {
  if (command === 'reload') actions.reload(pageId);
  else actions.zoom(pageId, ZOOM_STEPS[command]);
}

type PanelKeys = ReadonlyArray<readonly [string, BrowserPanelCommand]>;

const PANEL_KEYS: PanelKeys = [
  ['cmd+l', 'focus-address'],
  ['cmd+r', 'reload'],
];
// Pressed inside the page these zoom the page; pressed in the app they keep zooming Frink.
const PAGE_ZOOM_KEYS: PanelKeys = [
  ['cmd+plus', 'zoom-in'],
  ['cmd+minus', 'zoom-out'],
  ['cmd+0', 'zoom-reset'],
];

// Select all, clipboard, plain-text paste, undo, redo, bold, italic, underline: a page's own
// fields answer these.
const PAGE_EDITING_CHORDS = 'a c v x shift+v z shift+z y b i u'
  .split(' ')
  .map((key) => `cmd+${key}`);

/** Every app chord a focused page should hand back, as the platform writes it; editing chords
 * stay with the page. */
export function forwardedHotkeys(config: CustomHotkeysConfig, isMac: boolean): string[] {
  const app = ALL_SHORTCUT_ACTIONS.filter((action) => !action.contextOnly).flatMap((action) => {
    const hotkey = getResolvedHotkey(action.id, config);
    return hotkey ? [hotkey] : [];
  });
  const panel = [...PANEL_KEYS, ...PAGE_ZOOM_KEYS].map(([hotkey]) => hotkey);
  const all = [...app, ...panel];
  const editing = new Set(PAGE_EDITING_CHORDS.map((hotkey) => toPlatformHotkey(hotkey, isMac)));
  const platform = all.map((hotkey) => toPlatformHotkey(hotkey, isMac));
  return [...new Set(platform.filter((hotkey) => !editing.has(hotkey)))];
}

function matchPanelCommand(
  e: HotkeyEventLike,
  isMac: boolean,
  keys: PanelKeys = PANEL_KEYS,
): BrowserPanelCommand | null {
  const hit = keys.find(([hotkey]) => matchesHotkey(e, toPlatformHotkey(hotkey, isMac)));
  return hit?.[1] ?? null;
}

function asKeyboardInit(event: BrowserShortcutEvent) {
  return {
    key: event.key,
    code: event.code,
    altKey: event.alt,
    ctrlKey: event.control,
    metaKey: event.meta,
    shiftKey: event.shift,
    repeat: event.repeat,
  } satisfies KeyboardEventInit & HotkeyEventLike;
}

const panelHandlers = new Map<string, Set<(command: BrowserPanelCommand) => void>>();
const addressFocusRequests = new Map<string, number>();
// Long enough for the tab's first lazy load; a stale request never steals focus later.
const ADDRESS_FOCUS_WINDOW_MS = 2_000;

/** The Browser shortcut opened this chat's tab: its empty state may take the keyboard. */
export function requestAddressFocus(chatId: string): void {
  addressFocusRequests.set(chatId, Date.now());
}

/** True once, just after `requestAddressFocus`; any other mount leaves focus where it is. */
export function takeAddressFocusRequest(chatId: string): boolean {
  const at = addressFocusRequests.get(chatId);
  addressFocusRequests.delete(chatId);
  return at !== undefined && Date.now() - at < ADDRESS_FOCUS_WINDOW_MS;
}
let bridgeUsers = 0;
let stopForwarding: (() => void) | null = null;

/** A chord pressed inside a page: the panel keys go to that chat's panel, the rest to the app. */
function onForwardedShortcut(event: BrowserShortcutEvent): void {
  const init = asKeyboardInit(event);
  if (runBrowserKey(event.chatId, init, true)) return;
  const command = matchPanelCommand(init, isMacOS(), [...PAGE_ZOOM_KEYS, ...PANEL_KEYS]);
  if (command) {
    for (const handler of panelHandlers.get(event.chatId) ?? []) handler(command);
    return;
  }
  const focused = document.activeElement;
  const target = focused instanceof HTMLElement ? focused : document.body;
  target.dispatchEvent(new KeyboardEvent('keydown', { ...init, bubbles: true, cancelable: true }));
}

/** Absent outside the desktop app, e.g. in renderer tests. */
function desktopBrowserBridge(): BrowserShortcutBridge | undefined {
  return window.desktopApi?.browser;
}

/** Tells main which chords a focused page hands back, and replays them into the app's hotkeys. */
export function useBrowserShortcutBridge(bridge?: BrowserShortcutBridge): void {
  const config = useAtomValue(customHotkeysAtom);
  useEffect(() => {
    const target = bridge ?? desktopBrowserBridge();
    const isMac = isMacOS();
    target?.setShortcuts({
      hotkeys: forwardedHotkeys(config, isMac),
      browserHotkeys: browserKeyChords(isMac),
    });
  }, [bridge, config]);
  useEffect(() => {
    const target = bridge ?? desktopBrowserBridge();
    if (!target) return;
    if (bridgeUsers++ === 0) stopForwarding = target.onShortcut(onForwardedShortcut);
    return () => {
      if (--bridgeUsers > 0) return;
      stopForwarding?.();
      stopForwarding = null;
    };
  }, [bridge]);
}

/** Cmd/Ctrl+L and Cmd/Ctrl+R for one chat's panel: from inside its page, or from the app while
 * `isPaneActive`. */
export function useBrowserPanelCommands(
  chatId: string,
  isPaneActive: boolean,
  onCommand: (command: BrowserPanelCommand) => void,
): void {
  const latest = useRef(onCommand);
  latest.current = onCommand;
  useEffect(() => {
    const handler = (command: BrowserPanelCommand): void => latest.current(command);
    const handlers = panelHandlers.get(chatId) ?? new Set();
    handlers.add(handler);
    panelHandlers.set(chatId, handlers);
    return () => {
      handlers.delete(handler);
      if (handlers.size === 0) panelHandlers.delete(chatId);
    };
  }, [chatId]);
  useEffect(() => {
    if (!isPaneActive) return;
    const onKeyDown = (e: KeyboardEvent): void => {
      // A terminal keeps Ctrl+L (clear) and Ctrl+R (history search).
      if (e.target instanceof HTMLElement && e.target.closest('.xterm')) return;
      const command = matchPanelCommand(e, isMacOS());
      if (!command) return;
      e.preventDefault();
      e.stopPropagation();
      latest.current(command);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isPaneActive]);
}
