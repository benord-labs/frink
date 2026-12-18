import type { BrowserPickEvent, PickedElement } from '../../../../shared/types/browser';
import { MAX_PICKED, type PickKey, PickSession, type PickTarget } from './pick';

export { MAX_PICKED, type PickTarget } from './pick';
export { chatSourceFolder, pickTargetFor } from './page-target';

type PickListener = (event: BrowserPickEvent) => void;

const PICK_KEYS = new Map<string, PickKey>(
  (['ArrowUp', 'ArrowDown', 'Enter', 'Escape'] as const).map((key) => [key, key]),
);

type Live = { session: PickSession; contentsId: number; key: (key: PickKey) => boolean };

const sessions = new Map<string, Live>();
const states = new Map<string, NonNullable<BrowserPickEvent['state']>>();
const listeners = new Map<string, Set<PickListener>>();
/** Parts from picks that ended while no panel was listening, the latest few; the next listener
 * gets them. */
const unheard = new Map<string, PickedElement[]>();

function publish(chatId: string, event: BrowserPickEvent): void {
  if (event.state) states.set(chatId, event.state);
  else states.delete(chatId);
  for (const listener of listeners.get(chatId) ?? []) listener(event);
}

function deliver(chatId: string, picked: PickedElement[]): void {
  if (picked.length === 0) return;
  if (listeners.get(chatId)?.size) publish(chatId, { state: states.get(chatId) ?? null, picked });
  else unheard.set(chatId, [...(unheard.get(chatId) ?? []), ...picked].slice(-MAX_PICKED));
}

/** Starts picking on `target` for the chat, finishing any pick the chat already had. The new
 * session replaces the old one at once but only starts once the old one is entirely off its page. */
export function startPick(chatId: string, target: PickTarget): Promise<void> {
  const previous = sessions.get(chatId)?.session.finish();
  const session: PickSession = new PickSession(
    target,
    (state) => {
      if (sessions.get(chatId)?.session !== session) return;
      if (!state) sessions.delete(chatId);
      publish(chatId, { state });
    },
    (picked) => deliver(chatId, picked),
    previous,
  );
  const key = (pressed: PickKey) => session.key(pressed);
  sessions.set(chatId, { session, contentsId: target.contentsId, key });
  // A previous pick still handing over its parts no longer counts as the chat's pick.
  if (states.has(chatId)) publish(chatId, { state: null });
  return session.start();
}

/** Ends the chat's pick and hands its parts to the composer, unless it runs on `keepPageId` (the
 * page the user just selected). */
export async function finishPick(chatId: string, keepPageId?: string): Promise<void> {
  if (keepPageId && states.get(chatId)?.pageId === keepPageId) return;
  await sessions.get(chatId)?.session.finish();
}

/** A key pressed in one of the chat's pages; true when the picker on that page took it. */
export function pickKey(
  chatId: string,
  contentsId: number,
  input: { type: string; key: string; meta: boolean; control: boolean; alt: boolean },
): boolean {
  const entry = sessions.get(chatId);
  const key = PICK_KEYS.get(input.key);
  // Keys that type no text, like the arrows and Esc, arrive as rawKeyDown.
  const down = input.type === 'keyDown' || input.type === 'rawKeyDown';
  if (!entry || !key || !down || entry.contentsId !== contentsId) return false;
  return !input.meta && !input.control && !input.alt && entry.key(key);
}

/** Emits the chat's pick state at once (null when not picking), then every change and every
 * finished pick's parts. */
export function onPickState(chatId: string, listener: PickListener): () => void {
  let set = listeners.get(chatId);
  if (!set) {
    set = new Set();
    listeners.set(chatId, set);
  }
  set.add(listener);
  const first: BrowserPickEvent = { state: states.get(chatId) ?? null };
  const picked = unheard.get(chatId);
  if (picked) first.picked = picked;
  unheard.delete(chatId);
  listener(first);
  const owned = set;
  return () => {
    owned.delete(listener);
    if (owned.size === 0 && listeners.get(chatId) === owned) listeners.delete(chatId);
  };
}
