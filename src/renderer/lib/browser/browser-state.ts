import { useCallback, useSyncExternalStore } from 'react';
import type { BrowserPageState, BrowserState } from '../../../shared/types/browser';
import { trpcClient } from '../trpc';

/** Starts a live feed of one chat's browser state; returns the stop function. */
type BrowserStateSource = (chatId: string, onState: (state: BrowserState) => void) => () => void;

type Entry = { state: BrowserState | null; listeners: Set<() => void>; stop: () => void };

/** One feed per chat however many panes, headers and dots read it; stopped with its last reader. */
export function createBrowserStateStore(source: BrowserStateSource) {
  const entries = new Map<string, Entry>();
  return {
    get: (chatId: string): BrowserState | null => entries.get(chatId)?.state ?? null,
    subscribe(chatId: string, listener: () => void): () => void {
      let entry = entries.get(chatId);
      if (!entry) {
        const created: Entry = { state: null, listeners: new Set(), stop: () => undefined };
        entries.set(chatId, created);
        created.stop = source(chatId, (state) => {
          created.state = state;
          for (const notify of created.listeners) notify();
        });
        entry = created;
      }
      entry.listeners.add(listener);
      const owned = entry;
      return () => {
        owned.listeners.delete(listener);
        if (owned.listeners.size > 0 || entries.get(chatId) !== owned) return;
        entries.delete(chatId);
        owned.stop();
      };
    },
  };
}

export type BrowserStateStore = ReturnType<typeof createBrowserStateStore>;

function trpcBrowserState(chatId: string, onState: (state: BrowserState) => void): () => void {
  const subscription = trpcClient.browser.state.subscribe(
    { chatId },
    { onData: onState, onError: () => undefined },
  );
  return () => subscription.unsubscribe();
}

const browserStateStore = createBrowserStateStore(trpcBrowserState);

/** One value derived from this chat's browser state, re-rendering only when it changes; `select`
 * must be stable, e.g. a module-level function. */
export function useBrowserStateSelector<T>(
  chatId: string | null,
  select: (state: BrowserState | null) => T,
  store: BrowserStateStore = browserStateStore,
): T {
  const subscribe = useCallback(
    (listener: () => void) => (chatId ? store.subscribe(chatId, listener) : () => undefined),
    [chatId, store],
  );
  const read = useCallback(
    () => select(chatId ? store.get(chatId) : null),
    [chatId, select, store],
  );
  return useSyncExternalStore(subscribe, read, read);
}

function wholeState(state: BrowserState | null): BrowserState | null {
  return state;
}

/** This chat's browser as main reports it; null until the first report, or when `chatId` is null. */
export function useBrowserState(
  chatId: string | null,
  store: BrowserStateStore = browserStateStore,
): BrowserState | null {
  return useBrowserStateSelector(chatId, wholeState, store);
}

export function activeBrowserPage(state: BrowserState | null): BrowserPageState | null {
  return state?.pages.find((page) => page.pageId === state.activePageId) ?? null;
}
