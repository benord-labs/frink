import { useEffect, useRef } from 'react';
import { type HotkeyEventLike, matchesHotkey } from '../../hotkeys/match-hotkey';
import { hotkeyStringToKeys, keysToDisplayPlatform } from '../../hotkeys/shortcut-registry';
import { isMacOS } from '../../utils/platform';

/** Keys that are the browser's only while it has the keyboard: the cursor is in a page or in the
 * panel around it. Anywhere else Frink's own shortcuts keep them. */
const BROWSER_KEYS = [
  { mac: 'cmd+t', other: 'ctrl+t', command: 'new-page' },
  { mac: 'cmd+w', other: 'ctrl+w', command: 'close-page' },
  { mac: 'cmd+shift+t', other: 'ctrl+shift+t', command: 'reopen-page' },
  { mac: 'ctrl+tab', other: 'ctrl+tab', command: 'next-page' },
  { mac: 'ctrl+shift+tab', other: 'ctrl+shift+tab', command: 'previous-page' },
  { mac: 'cmd+[', other: 'alt+arrowleft', command: 'back' },
  { mac: 'cmd+]', other: 'alt+arrowright', command: 'forward' },
  { mac: 'cmd+f', other: 'ctrl+f', command: 'find' },
] as const;

export type BrowserKeyCommand = (typeof BROWSER_KEYS)[number]['command'];

export const browserKeyChords = (isMac: boolean): string[] =>
  BROWSER_KEYS.map(({ mac, other }) => (isMac ? mac : other));

/** The command's keys as this platform writes them: ⌘⇧T, or Ctrl+Shift+T. */
export function browserKeyLabel(command: BrowserKeyCommand): string {
  const isMac = isMacOS();
  const row = BROWSER_KEYS.find((candidate) => candidate.command === command);
  return row ? keysToDisplayPlatform(hotkeyStringToKeys(isMac ? row.mac : row.other), isMac) : '';
}

type Panel = { isActive: boolean; run: (command: BrowserKeyCommand) => void };
const panels = new Map<string, Set<Panel>>();

const PANEL = 'data-browser-panel';

/** Marks the element around a chat's browser; a key pressed inside it is the browser's. */
export function markBrowserPanel(element: HTMLElement, chatId: string): void {
  element.setAttribute(PANEL, chatId);
}

function commandFor(event: HotkeyEventLike): BrowserKeyCommand | null {
  const isMac = isMacOS();
  const hit = BROWSER_KEYS.find(({ mac, other }) => matchesHotkey(event, isMac ? mac : other));
  return hit?.command ?? null;
}

const panelAround = (target: EventTarget | null): string | null =>
  target instanceof Element ? (target.closest(`[${PANEL}]`)?.getAttribute(PANEL) ?? null) : null;

/** The panel the person last clicked or typed in; null once they turn to anything else. */
let panelInUse: string | null = null;
const noteUse = (event: Event): void => {
  panelInUse = panelAround(event.target);
};

/** A closed tab takes its focused button with it, and keys then land on the body: still this panel's
 * until the person turns elsewhere. */
const panelOfKey = ({ target }: Event): string | null =>
  target === document.body ? panelInUse : panelAround(target);

/** Wraps a listener for Frink's own shortcuts: a key pressed in a browser panel that answers it is
 * left to that panel. */
export function exceptBrowserKeys(
  handle: (event: KeyboardEvent) => void,
): (event: KeyboardEvent) => void {
  return (event) => {
    const chatId = panelOfKey(event);
    if (chatId !== null && panels.has(chatId) && commandFor(event)) return;
    handle(event);
  };
}

function focusPanel(chatId: string): void {
  const around = [...document.querySelectorAll<HTMLElement>(`[${PANEL}]`)];
  around.find((element) => panelAround(element) === chatId)?.focus({ preventScroll: true });
}

/** No field or button holds the keyboard: only a panel does, or nothing. */
export function hasBrowserFocusToGive(): boolean {
  const focused = document.activeElement;
  return !focused || focused === document.body || focused.hasAttribute(PANEL);
}

/** Runs the chat's browser key, once however many panes show that chat and however long it is held;
 * false when it is none. */
export function runBrowserKey(
  chatId: string,
  event: HotkeyEventLike & Pick<KeyboardEvent, 'repeat'>,
  isFromPage = false,
): boolean {
  const shown = [...(panels.get(chatId) ?? [])];
  const command = shown.length > 0 && commandFor(event);
  if (!command) return false;
  if (event.repeat) return true;
  // The page lost the keyboard to Frink; held by the panel, the next key is the browser's too.
  if (isFromPage) focusPanel(chatId);
  (shown.find((panel) => panel.isActive) ?? shown[0]).run(command);
  return true;
}

/** Answers the browser's keys for one chat's panel. */
export function useBrowserKeys(
  chatId: string,
  isActive: boolean,
  onKey: (command: BrowserKeyCommand) => void,
): void {
  const panel = useRef<Panel>({ isActive, run: onKey });
  panel.current.isActive = isActive;
  panel.current.run = onKey;
  useEffect(() => {
    const own = panel.current;
    const shown = panels.get(chatId) ?? new Set();
    panels.set(chatId, shown.add(own));
    const onKeyDown = (event: KeyboardEvent): void => {
      if (panelOfKey(event) !== chatId || !runBrowserKey(chatId, event)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('focusin', noteUse, true);
    window.addEventListener('pointerdown', noteUse, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      shown.delete(own);
      if (shown.size > 0) return;
      panels.delete(chatId);
      if (panelInUse === chatId) panelInUse = null;
    };
  }, [chatId]);
}
