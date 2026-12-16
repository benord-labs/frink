import type { BrowserPickState, PickedElement } from '../../../../shared/types/browser';
import { PickSession, type PickTarget } from './pick';

export { MAX_PICKED, type PickTarget } from './pick';
export { chatSourceFolder, pickTargetFor } from './page-target';

type PickListener = (state: BrowserPickState | null) => void;

const sessions = new Map<string, PickSession>();
const states = new Map<string, BrowserPickState>();
const listeners = new Map<string, Set<PickListener>>();

function publish(chatId: string, state: BrowserPickState | null): void {
  if (state) states.set(chatId, state);
  else states.delete(chatId);
  for (const listener of listeners.get(chatId) ?? []) listener(state);
}

/** Starts picking on `target` for the chat, ending any pick the chat already had. The new session
 * replaces the old one at once but only starts once the old one is entirely off its page. */
export function startPick(chatId: string, target: PickTarget): Promise<void> {
  const previous = sessions.get(chatId)?.cancel();
  const session: PickSession = new PickSession(
    target,
    (state) => {
      if (sessions.get(chatId) !== session) return;
      if (!state) sessions.delete(chatId);
      publish(chatId, state);
    },
    previous,
  );
  sessions.set(chatId, session);
  // A previous pick still collecting its result no longer counts as the chat's pick.
  if (states.has(chatId)) publish(chatId, null);
  return session.start();
}

/** Ends the chat's pick and returns the picked elements; empty when nothing was being picked. */
export function finishPick(chatId: string): Promise<PickedElement[]> {
  return sessions.get(chatId)?.done() ?? Promise.resolve([]);
}

/** Ends the chat's pick, unless it runs on `keepPageId` (the page the user just selected). */
export async function cancelPick(chatId: string, keepPageId?: string): Promise<void> {
  if (keepPageId && states.get(chatId)?.pageId === keepPageId) return;
  await sessions.get(chatId)?.cancel();
}

/** Emits the chat's pick state at once (null when not picking), then every change. */
export function onPickState(chatId: string, listener: PickListener): () => void {
  let set = listeners.get(chatId);
  if (!set) {
    set = new Set();
    listeners.set(chatId, set);
  }
  set.add(listener);
  listener(states.get(chatId) ?? null);
  const owned = set;
  return () => {
    owned.delete(listener);
    if (owned.size === 0 && listeners.get(chatId) === owned) listeners.delete(chatId);
  };
}
