import { access } from 'node:fs/promises';
import path from 'node:path';
import type { ResolvedNode, ResolvedPoint } from './actionability';
import { objectIdFor } from './actionability';
import type { CdpParams, CdpValue } from '../types';
import type { BrowserCdp } from './cdp-session';
import { ACRONYM_WORD_START, NAME_WORD_START, SECRET_AUTOCOMPLETE, SECRET_NAME } from './dom-hints';

/** Sends one command that changes the page; refused once the checked document is gone. */
export type Write = <T>(method: string, params: CdpParams, sessionId?: string) => Promise<T>;

/** Sends one trusted Input.* event to the page, raced against dialogs and the abort signal. */
export type Dispatch = (method: string, params: CdpParams) => Promise<void>;

/** A pressed mouse button that still owes a mouseReleased. */
export type MouseState = {
  down: { x: number; y: number; button: string; clickCount: number } | null;
};

type KeyModifier = 'Alt' | 'Control' | 'Meta' | 'Shift' | 'ControlOrMeta';
type MouseButton = 'left' | 'right' | 'middle';

const MODIFIER_BITS = { Alt: 1, Control: 2, Meta: 4, Shift: 8 } as const;

type KeyDef = { key: string; code: string; keyCode: number; text?: string };

const NAMED_KEYS = new Map<string, KeyDef>(
  Object.entries({
    Enter: { key: 'Enter', code: 'Enter', keyCode: 13, text: '\r' },
    Tab: { key: 'Tab', code: 'Tab', keyCode: 9 },
    Escape: { key: 'Escape', code: 'Escape', keyCode: 27 },
    Backspace: { key: 'Backspace', code: 'Backspace', keyCode: 8 },
    Delete: { key: 'Delete', code: 'Delete', keyCode: 46 },
    Insert: { key: 'Insert', code: 'Insert', keyCode: 45 },
    ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37 },
    ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', keyCode: 38 },
    ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 },
    ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', keyCode: 40 },
    Home: { key: 'Home', code: 'Home', keyCode: 36 },
    End: { key: 'End', code: 'End', keyCode: 35 },
    PageUp: { key: 'PageUp', code: 'PageUp', keyCode: 33 },
    PageDown: { key: 'PageDown', code: 'PageDown', keyCode: 34 },
    ' ': { key: ' ', code: 'Space', keyCode: 32, text: ' ' },
  } satisfies Record<string, KeyDef>),
);
const KEY_ALIASES = new Map<string, string>(
  Object.entries({
    Esc: 'Escape',
    Return: 'Enter',
    Space: ' ',
    Up: 'ArrowUp',
    Down: 'ArrowDown',
    Left: 'ArrowLeft',
    Right: 'ArrowRight',
    Del: 'Delete',
  }),
);
// macOS runs these shortcuts through the app menu, which CDP key events never reach.
const MAC_EDIT_COMMANDS = new Map<string, string>(
  Object.entries({ a: 'selectAll', c: 'copy', x: 'cut', v: 'paste', z: 'undo' }),
);

function keyDef(name: string): KeyDef {
  const key = KEY_ALIASES.get(name) ?? name;
  const named = NAMED_KEYS.get(key) ?? (/^F([1-9]|1[0-2])$/.test(key) ? fnKey(key) : undefined);
  if (named) return named;
  if ([...key].length !== 1) {
    throw new Error(
      `Unknown key ${JSON.stringify(name)}. Use one character or a name like Enter, Tab, Escape, ArrowDown.`,
    );
  }
  const upper = key.toUpperCase();
  if (/^[A-Z]$/.test(upper))
    return { key, code: `Key${upper}`, keyCode: upper.charCodeAt(0), text: key };
  if (/^\d$/.test(key)) return { key, code: `Digit${key}`, keyCode: key.charCodeAt(0), text: key };
  return { key, code: '', keyCode: 0, text: key };
}

function fnKey(key: string): KeyDef {
  return { key, code: key, keyCode: 111 + Number(key.slice(1)) };
}

function modifierMask(modifiers: readonly KeyModifier[], platform: NodeJS.Platform): number {
  let mask = 0;
  for (const modifier of modifiers) {
    const resolved =
      modifier === 'ControlOrMeta' ? (platform === 'darwin' ? 'Meta' : 'Control') : modifier;
    mask |= MODIFIER_BITS[resolved];
  }
  return mask;
}

type KeyEvent = {
  type: 'keyDown' | 'rawKeyDown' | 'keyUp';
  key: string;
  code: string;
  windowsVirtualKeyCode: number;
  modifiers: number;
  text?: string;
  unmodifiedText?: string;
  commands?: string[];
};
type KeyEvents = { down: KeyEvent; up: KeyEvent };

/** The keyDown/keyUp pair for one key press; text is only typed without Ctrl, Meta or Alt. */
export function keyEvents(
  name: string,
  modifiers: readonly KeyModifier[],
  platform: NodeJS.Platform,
): KeyEvents {
  const def = keyDef(name);
  const mask = modifierMask(modifiers, platform);
  const shortcut = (mask & (MODIFIER_BITS.Alt | MODIFIER_BITS.Control | MODIFIER_BITS.Meta)) !== 0;
  const shifted =
    (mask & MODIFIER_BITS.Shift) !== 0 && def.text?.length === 1 && /[a-z]/.test(def.text);
  const key = shifted ? def.key.toUpperCase() : def.key;
  const text = shortcut ? undefined : shifted ? def.text?.toUpperCase() : def.text;
  const base = { key, code: def.code, windowsVirtualKeyCode: def.keyCode, modifiers: mask };
  const command =
    platform === 'darwin' && mask & MODIFIER_BITS.Meta
      ? MAC_EDIT_COMMANDS.get(def.key.toLowerCase())
      : undefined;
  const commands =
    command === 'undo' && mask & MODIFIER_BITS.Shift ? ['redo'] : command ? [command] : undefined;
  const down: KeyEvent = { ...base, type: text ? 'keyDown' : 'rawKeyDown' };
  if (text) {
    down.text = text;
    down.unmodifiedText = def.text;
  }
  if (commands) down.commands = commands;
  return { down, up: { ...base, type: 'keyUp' } };
}

export function comboLabel(key: string, modifiers: readonly KeyModifier[]): string {
  return [...modifiers, key].join('+');
}

type MouseEventExtras = {
  button?: string;
  buttons?: number;
  clickCount?: number;
  deltaX?: number;
  deltaY?: number;
};
type MouseEventParams = MouseEventExtras & { type: string; x: number; y: number };

function mouse(type: string, x: number, y: number, extra: MouseEventExtras = {}): MouseEventParams {
  return { type, x, y, button: 'left', ...extra };
}

export async function hoverAt(dispatch: Dispatch, point: ResolvedPoint): Promise<void> {
  await dispatch(
    'Input.dispatchMouseEvent',
    mouse('mouseMoved', point.x, point.y, { button: 'none' }),
  );
}

/** One click per count, as a real double click sends them; the caller releases a stuck button. */
export async function clickAt(
  dispatch: Dispatch,
  point: ResolvedPoint,
  button: MouseButton,
  clickCount: number,
  state: MouseState,
): Promise<void> {
  await hoverAt(dispatch, point);
  for (let count = 1; count <= clickCount; count += 1) {
    const params = mouse('mousePressed', point.x, point.y, { button, clickCount: count });
    state.down = { x: point.x, y: point.y, button, clickCount: count };
    await dispatch('Input.dispatchMouseEvent', params);
    // The release is on the wire even if a dialog it opens interrupts the wait for its reply.
    state.down = null;
    await dispatch('Input.dispatchMouseEvent', { ...params, type: 'mouseReleased' });
  }
}

/** Releases a button an interrupted click left pressed, without waiting on a dialog. */
export function releaseMouse(cdp: BrowserCdp, state: MouseState): void {
  if (!state.down) return;
  const { x, y, button, clickCount } = state.down;
  state.down = null;
  cdp
    .sendUnchecked('Input.dispatchMouseEvent', mouse('mouseReleased', x, y, { button, clickCount }))
    .catch(() => undefined);
}

export async function pressKey(
  dispatch: Dispatch,
  key: string,
  modifiers: readonly KeyModifier[],
  platform: NodeJS.Platform,
): Promise<void> {
  const events = keyEvents(key, modifiers, platform);
  await dispatch('Input.dispatchKeyEvent', events.down);
  await dispatch('Input.dispatchKeyEvent', events.up);
}

export async function focusNode(write: Write, node: ResolvedNode): Promise<void> {
  await write('DOM.focus', { backendNodeId: node.backendNodeId }, node.sessionId);
}

// 'secret' for the fields snapshots mask (dom-hints); read-only and disabled fields refuse.
export const FIELD_STATE = `function(){const e=this.nodeType===9?this.activeElement:this;if(!e||(e===document.body&&!e.isContentEditable))return "is not a text field; pass ref or selector";if(e.tagName==="IFRAME")return "secret";if(e.disabled)return "is disabled";if(e.readOnly)return "is read-only";const a=(e.getAttribute&&e.getAttribute("autocomplete")||"").toLowerCase(),n=((e.name||"")+" "+(e.id||"")).replace(/${NAME_WORD_START.source}/g,"$1-$2").replace(/${ACRONYM_WORD_START.source}/g,"$1-$2").replace(/_/g,"-");return e.type==="password"||/${SECRET_AUTOCOMPLETE.source}/.test(a)||/${SECRET_NAME.source}/i.test(n)?"secret":"ok"}`;

/** 'ok', 'secret', or why the field cannot take text. Without a node, reads the focused element. */
export async function fieldState(cdp: BrowserCdp, node: ResolvedNode | null): Promise<string> {
  const objectId = node
    ? await objectIdFor(cdp, node)
    : (
        await cdp.send<{ result: { objectId: string } }>('Runtime.evaluate', {
          expression: 'document',
        })
      ).result.objectId;
  const { result } = await cdp.send<{ result: { value?: string } }>(
    'Runtime.callFunctionOn',
    { objectId, functionDeclaration: FIELD_STATE, returnByValue: true },
    node?.sessionId,
  );
  return result.value ?? 'ok';
}

/** Types into the focused element; `clear` selects its current value first so the text replaces it. */
export async function typeText(dispatch: Dispatch, text: string, clear: boolean): Promise<void> {
  if (clear) {
    await dispatch('Input.dispatchKeyEvent', { type: 'rawKeyDown', commands: ['selectAll'] });
    await dispatch('Input.dispatchKeyEvent', { type: 'keyUp' });
    if (!text) await pressKey(dispatch, 'Delete', [], process.platform);
  }
  if (text) await dispatch('Input.insertText', { text });
}

const SELECT_OPTIONS = `function(values){if(this.tagName!=="SELECT")return {error:"is not a native <select>; click it open, then click the option"};const opts=[...this.options],picked=[];for(const v of values){const o=opts.find(o=>o.value===v||o.label===v||o.text.trim()===v);if(!o)return {error:"has no option "+JSON.stringify(v)+"; options: "+opts.slice(0,20).map(o=>JSON.stringify(o.label)).join(", ")};picked.push(o)}if(!this.multiple&&picked.length>1)return {error:"takes one value"};for(const o of opts)o.selected=picked.includes(o);this.dispatchEvent(new Event("input",{bubbles:true}));this.dispatchEvent(new Event("change",{bubbles:true}));return {selected:picked.map(o=>o.label)}}`;

/** Selects options of a native <select> by value or label and fires input and change. */
export async function selectOptions(
  cdp: BrowserCdp,
  write: Write,
  node: ResolvedNode,
  values: readonly string[],
): Promise<string[]> {
  const objectId = await objectIdFor(cdp, node);
  const { result } = await write<{
    result: { value?: { selected?: string[]; error?: string } };
  }>(
    'Runtime.callFunctionOn',
    {
      objectId,
      functionDeclaration: SELECT_OPTIONS,
      arguments: [{ value: values }],
      returnByValue: true,
    },
    node.sessionId,
  );
  if (!result.value?.selected)
    throw new Error(`${node.label} ${result.value?.error ?? 'cannot be selected'}`);
  return result.value.selected;
}

export async function wheelAt(
  dispatch: Dispatch,
  x: number,
  y: number,
  deltaX: number,
  deltaY: number,
): Promise<void> {
  await dispatch(
    'Input.dispatchMouseEvent',
    mouse('mouseWheel', x, y, { button: 'none', deltaX, deltaY }),
  );
}

const DRAG_STEPS = 5;
const DRAG_INTERCEPT_MS = 1_000;

/** `wait` gives the drag's data, or null when none came within a second of the call. */
type DragInterception = { wait: () => Promise<CdpValue>; dispose: () => void };

/** Listens from the start, so an early interception counts; the timer starts only with `wait`, so
 * a slow press and moves on a busy page never use it up. */
function dragIntercepted(cdp: BrowserCdp): DragInterception {
  let resolve: (data: CdpValue) => void = () => {};
  const data = new Promise<CdpValue>((done) => {
    resolve = done;
  });
  const off = cdp.on((method, params) => {
    // Input.dragIntercepted carries { data: DragData } per the protocol.
    if (method === 'Input.dragIntercepted') resolve(params.data);
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    wait: () => {
      timer = setTimeout(() => resolve(null), DRAG_INTERCEPT_MS);
      return data;
    },
    dispose: () => {
      clearTimeout(timer);
      off();
    },
  };
}

/** HTML5 drags are intercepted and replayed as drag events; pointer-driven drags just move. */
export async function dragTo(
  cdp: BrowserCdp,
  dispatch: Dispatch,
  from: ResolvedPoint,
  to: ResolvedPoint,
  state: MouseState,
): Promise<'html5' | 'pointer'> {
  await cdp.send('Input.setInterceptDrags', { enabled: true });
  const intercepted = dragIntercepted(cdp);
  try {
    await hoverAt(dispatch, from);
    state.down = { x: from.x, y: from.y, button: 'left', clickCount: 1 };
    await dispatch(
      'Input.dispatchMouseEvent',
      mouse('mousePressed', from.x, from.y, { clickCount: 1 }),
    );
    for (let step = 1; step <= DRAG_STEPS; step += 1) {
      const x = from.x + ((to.x - from.x) * step) / DRAG_STEPS;
      const y = from.y + ((to.y - from.y) * step) / DRAG_STEPS;
      state.down = { x, y, button: 'left', clickCount: 1 };
      await dispatch('Input.dispatchMouseEvent', mouse('mouseMoved', x, y, { buttons: 1 }));
    }
    const data = await intercepted.wait();
    if (data) {
      for (const type of ['dragEnter', 'dragOver', 'drop']) {
        await dispatch('Input.dispatchDragEvent', { type, x: to.x, y: to.y, data });
      }
    }
    state.down = null;
    await dispatch(
      'Input.dispatchMouseEvent',
      mouse('mouseReleased', to.x, to.y, { clickCount: 1 }),
    );
    return data ? 'html5' : 'pointer';
  } finally {
    intercepted.dispose();
    cdp.sendUnchecked('Input.setInterceptDrags', { enabled: false }).catch(() => undefined);
  }
}

/** Files must be absolute paths that exist; the page sees them as the user's choice. */
export async function uploadFiles(
  write: Write,
  node: ResolvedNode,
  paths: readonly string[],
): Promise<void> {
  for (const file of paths) {
    if (!path.isAbsolute(file)) throw new Error(`${JSON.stringify(file)} is not an absolute path`);
    await access(file).catch(() => {
      throw new Error(`File not found: ${file}`);
    });
  }
  await write(
    'DOM.setFileInputFiles',
    { files: [...paths], backendNodeId: node.backendNodeId },
    node.sessionId,
  );
}
