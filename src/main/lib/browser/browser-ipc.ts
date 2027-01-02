import {
  BrowserWindow,
  type Input,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  ipcMain,
  type WebContents,
} from 'electron';
import log from 'electron-log';
import { z } from 'zod';
import {
  isBrowserFreezeRequest,
  isBrowserPresentRequest,
} from '../../../shared/lib/browser/ipc-payloads';
import {
  BROWSER_CHANNELS,
  type BrowserPresentRequest,
  type BrowserShortcutEvent,
  type BrowserShortcutsRequest,
} from '../../../shared/types/browser';
import { isAppPageKey } from '../../../shared/types/apps';
import { assertMainFrameSender } from '../../windows/native-view';
import { pickKey } from './pick';
import type { BrowserRegistry } from './types';

type GetHost = () => BrowserWindow | null;

/** A Cmd/Ctrl chord the renderer handles itself, matched against Electron's `Input`. */
export type ForwardedChord = {
  key: string;
  meta: boolean;
  control: boolean;
  alt: boolean;
  shift: boolean;
};

const hotkeysSchema = z.array(z.string().min(1).max(64)).max(400);
const shortcutsRequestSchema = z.strictObject({
  hotkeys: hotkeysSchema,
  browserHotkeys: hotkeysSchema,
}) satisfies z.ZodType<BrowserShortcutsRequest>;

// Physical keys for registry names whose `Input.key` changes with Shift, Option or the layout.
const CODE_FOR_KEY: ReadonlyMap<string, string> = new Map([
  ['+', 'equal'],
  ['=', 'equal'],
  ['equal', 'equal'],
  ['-', 'minus'],
  ['/', 'slash'],
  ['\\', 'backslash'],
  [',', 'comma'],
  ['.', 'period'],
  [';', 'semicolon'],
  ['[', 'bracketleft'],
  [']', 'bracketright'],
  ['`', 'backquote'],
]);
// Registry key names as `Input.key` spells them.
const KEY_ALIASES: ReadonlyMap<string, string> = new Map([
  ['esc', 'escape'],
  ['return', 'enter'],
  ['space', ' '],
  ['plus', '+'],
  ['minus', '-'],
  ['up', 'arrowup'],
  ['down', 'arrowdown'],
  ['left', 'arrowleft'],
  ['right', 'arrowright'],
]);

const TYPED_LETTER_OR_DIGIT = /^[a-z0-9]$/;
// Modifiers, then the key, which may itself be "+" as in `cmd++`.
const HOTKEY_PARTS = /^(?:(.*)\+)?(.+)$/s;

let forwardedChords: ForwardedChord[] = [];
let browserChords: ForwardedChord[] = [];
let handlersRegistered = false;
const pendingPresents = new Map<string, { request: BrowserPresentRequest; zoom: number }>();

function splitHotkey(hotkey: string) {
  const [, modifiers = '', last = ''] = HOTKEY_PARTS.exec(hotkey.toLowerCase()) ?? [];
  return { parts: modifiers.split('+'), last };
}

function hasModifier(parts: readonly string[], ...names: string[]): boolean {
  return parts.some((part) => names.includes(part));
}

/** Parses registry hotkey strings, where `cmd` is Ctrl off macOS; only chords holding Cmd or Ctrl,
 * or Alt with an arrow, are taken from the page. */
export function parseForwardedChords(
  hotkeys: readonly string[],
  platform: NodeJS.Platform = process.platform,
): ForwardedChord[] {
  const chords: ForwardedChord[] = [];
  const mac = platform === 'darwin';
  for (const hotkey of hotkeys) {
    const { parts, last } = splitHotkey(hotkey);
    if (!last) continue;
    const primary = hasModifier(parts, 'cmd', 'meta', 'command');
    const chord = {
      key: KEY_ALIASES.get(last) ?? last,
      meta: mac && primary,
      control: hasModifier(parts, 'ctrl', 'control') || (!mac && primary),
      alt: hasModifier(parts, 'alt', 'opt', 'option'),
      shift: hasModifier(parts, 'shift'),
    };
    const isAltArrow = chord.alt && chord.key.startsWith('arrow');
    if (chord.meta || chord.control || isAltArrow) chords.push(chord);
  }
  return chords;
}

/** Replaces the chords a focused page hands back to the app. */
export function setForwardedShortcuts(
  { hotkeys, browserHotkeys }: BrowserShortcutsRequest,
  platform: NodeJS.Platform = process.platform,
): void {
  forwardedChords = parseForwardedChords(hotkeys, platform);
  browserChords = parseForwardedChords(browserHotkeys, platform);
}

export function matchesForwardedChord(
  input: Pick<Input, 'key' | 'code' | 'meta' | 'control' | 'alt' | 'shift'>,
  chord: ForwardedChord,
  platform: NodeJS.Platform = process.platform,
): boolean {
  if (!sameModifiers(input, chord)) return false;
  const key = input.key.toLowerCase();
  if (isAltGrText(key, chord, platform)) return false;
  if (key === chord.key) return true;
  // A typed letter or digit is the key the person means, whatever the layout puts under it (Cmd+Z
  // on AZERTY is physical KeyW). Only a symbol that Option, Shift or the layout made falls back.
  return (
    !TYPED_LETTER_OR_DIGIT.test(key) && physicalKeys(chord.key).includes(input.code.toLowerCase())
  );
}

function sameModifiers(
  input: Pick<Input, 'meta' | 'control' | 'alt' | 'shift'>,
  chord: ForwardedChord,
) {
  const { meta, control, alt, shift } = chord;
  return (
    input.meta === meta && input.control === control && input.alt === alt && input.shift === shift
  );
}

/** Windows and Linux can report AltGr as Ctrl+Alt: the character it types, such as "}" for AltGr+0,
 * is text. macOS has no AltGr. */
function isAltGrText(key: string, chord: ForwardedChord, platform: NodeJS.Platform): boolean {
  if (platform === 'darwin' || !chord.control || !chord.alt) return false;
  return key.length === 1 && key !== chord.key;
}

/** The physical key codes a chord's key sits on, lower-cased. */
function physicalKeys(chordKey: string): Array<string | undefined> {
  return [CODE_FOR_KEY.get(chordKey), `key${chordKey}`, `digit${chordKey}`];
}

function trustedSender(event: IpcMainEvent | IpcMainInvokeEvent, getHost: GetHost): void {
  const senderHost = BrowserWindow.fromWebContents(event.sender);
  assertMainFrameSender(event, getHost(), senderHost, 'In-app browser');
}

/** Places a chat's page; the first show of a chat with no session yet creates the empty session. */
export function presentToSession(
  registry: BrowserRegistry,
  request: BrowserPresentRequest,
  zoom: number,
): void {
  const { chatId, bounds, epoch } = request;
  const session = registry.getSession(chatId);
  if (session) {
    session.present(bounds, zoom, epoch);
    return;
  }
  const waiting = pendingPresents.has(chatId);
  if (!waiting && bounds === null) return;
  pendingPresents.set(chatId, { request, zoom });
  if (waiting) return;
  registry.ensureSession(chatId).then(
    (created) => {
      const latest = pendingPresents.get(chatId);
      pendingPresents.delete(chatId);
      if (latest) created.present(latest.request.bounds, latest.zoom, latest.request.epoch);
    },
    (error) => {
      pendingPresents.delete(chatId);
      log.info('[browser] no browser for this chat', error);
    },
  );
}

/** Raw IPC for the slot in the main window: bounds, freeze stills and the forwarded chords. */
export function registerBrowserIpcHandlers(
  getHost: GetHost,
  getRegistry: () => BrowserRegistry,
): void {
  if (handlersRegistered) return;
  handlersRegistered = true;
  ipcMain.on(BROWSER_CHANNELS.present, (event, request) => {
    try {
      trustedSender(event, getHost);
      if (!isBrowserPresentRequest(request)) throw new TypeError('Invalid browser bounds');
      presentToSession(getRegistry(), request, event.sender.getZoomFactor());
    } catch (error) {
      log.warn('[browser] present refused', error);
    }
  });
  ipcMain.handle(BROWSER_CHANNELS.freeze, async (event, request) => {
    trustedSender(event, getHost);
    if (!isBrowserFreezeRequest(request)) throw new TypeError('Invalid browser freeze');
    return (await getRegistry().getSession(request.chatId)?.freeze(request.epoch)) ?? null;
  });
  ipcMain.on(BROWSER_CHANNELS.shortcuts, (event, request) => {
    try {
      trustedSender(event, getHost);
      setForwardedShortcuts(shortcutsRequestSchema.parse(request));
    } catch (error) {
      log.warn('[browser] shortcut list refused', error);
    }
  });
}

/** App shortcuts pressed inside a page go to the app, with keyboard focus handed back to it. */
function forwardShortcut(chatId: string, input: Input, getHost: GetHost): boolean {
  if (input.type !== 'keyDown') return false;
  const chords = isAppPageKey(chatId) ? forwardedChords : [...forwardedChords, ...browserChords];
  if (!chords.some((chord) => matchesForwardedChord(input, chord))) return false;
  const host = getHost();
  if (!host || host.isDestroyed()) return false;
  const shortcut: BrowserShortcutEvent = {
    chatId,
    key: input.key.slice(0, 40),
    code: input.code.slice(0, 40),
    alt: input.alt,
    control: input.control,
    meta: input.meta,
    shift: input.shift,
    repeat: input.isAutoRepeat,
  };
  host.webContents.focus();
  host.webContents.send(BROWSER_CHANNELS.shortcut, shortcut);
  return true;
}

/** App shortcuts pressed inside a page reach the app, and the picker's keys reach the picker; the
 * guest policy owns the right-click menu. */
export function installGuestInput(wc: WebContents, chatId: string, getHost: GetHost): void {
  wc.on('before-input-event', (event, input) => {
    if (forwardShortcut(chatId, input, getHost) || pickKey(chatId, wc.id, input)) {
      event.preventDefault();
    }
  });
}
