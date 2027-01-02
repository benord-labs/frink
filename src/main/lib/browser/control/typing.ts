import type { Input, WebContents } from 'electron';
import type { BrowserActInput } from '../../mcp/browser-tools/schemas';

/** Keys besides a character that change what is in a field. Insert pastes with Shift. */
const EDITING_KEYS: ReadonlySet<string> = new Set([
  'Backspace',
  'Delete',
  'Insert',
  'Process',
  'Dead',
  'Unidentified',
]);

const typedIn = new WeakSet<WebContents>();

/** Space alone scrolls a page. With Cmd or Ctrl, only paste, cut and the deleting keys write. */
const keyWrites = (key: string, isChord: boolean): boolean =>
  EDITING_KEYS.has(key) || (isChord ? /^[vx]$/i.test(key) : [...key].length === 1 && key !== ' ');

function writes({ type, key, meta, control, alt }: Input): boolean {
  if (type !== 'keyDown') return false;
  // Ctrl+Alt is AltGr on Windows and Linux, which types a character.
  return keyWrites(key, meta || (control && !alt));
}

/** Notes when the person may have written in the document shown, until the next one loads. */
export function watchTyping(wc: WebContents): void {
  wc.on('before-input-event', (_event, input) => {
    if (writes(input)) typedIn.add(wc);
  });
  // The right-click menu can paste without a key.
  wc.on('context-menu', (_event, { isEditable }) => {
    if (isEditable) typedIn.add(wc);
  });
  wc.on('did-navigate', () => typedIn.delete(wc));
}

const AGENT_WRITES: ReadonlySet<string> = new Set(['type', 'select', 'upload']);

function agentWrites(input: BrowserActInput): boolean {
  if (input.action !== 'press') return AGENT_WRITES.has(input.action);
  const isChord = input.modifiers?.some((name) => name !== 'Shift' && name !== 'Alt') ?? false;
  return keyWrites(input.key, isChord);
}

/** An agent's step that fills something in, such as a form it leaves for the person to send. */
export function noteAgentWriting(wc: WebContents, input: BrowserActInput): void {
  if (agentWrites(input)) typedIn.add(wc);
}

/** Whether closing this page could lose something the person or an agent wrote in it. */
export function mayHoldTyping(wc: WebContents): boolean {
  return typedIn.has(wc);
}
