import { useCallback, useEffect, useState } from 'react';
import type {
  BrowserPickEvent,
  BrowserPickState,
  PickedElement,
} from '../../../shared/types/browser';
import { pickedElementItems, sendToComposer } from '../chat-artifacts';
import { trpcClient } from '../trpc';
import type { BrowserActions } from './browser-actions';

/** Starts a feed of the chat's picker events; returns the stop function. */
export type PickStateSource = (
  chatId: string,
  onEvent: (event: BrowserPickEvent) => void,
) => () => void;

const trpcPickState: PickStateSource = (chatId, onEvent) => {
  const subscription = trpcClient.browser.pickState.subscribe(
    { chatId },
    { onData: onEvent, onError: () => onEvent({ state: null }) },
  );
  return () => subscription.unsubscribe();
};

/** The latest parts handed to a composer: every panel showing the chat hears each finished pick. */
const delivered = new Set<string>();
const DELIVERED_KEPT = 100;

function deliver(chatId: string, picked: PickedElement[]): void {
  const fresh = picked.filter((part) => !delivered.has(part.id));
  for (const part of fresh) delivered.add(part.id);
  for (const id of delivered) {
    if (delivered.size <= DELIVERED_KEPT) break;
    delivered.delete(id);
  }
  sendToComposer(chatId, fresh.flatMap(pickedElementItems));
}

export type ElementPicker = {
  /** Main's picker state; null when not picking. */
  pick: BrowserPickState | null;
  /** A start or done is on its way to main. */
  busy: boolean;
  start: () => void;
  done: () => void;
};

/** The toolbar's element picker. Main owns it, so Enter or Esc in the page, or leaving the page,
 * ends the pick too; however it ends, the picked parts go to the composer. */
export function useElementPicker(
  chatId: string,
  actions: Pick<BrowserActions, 'pick'>,
  source: PickStateSource = trpcPickState,
): ElementPicker {
  const [pick, setPick] = useState<BrowserPickState | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(
    () =>
      source(chatId, (event) => {
        setPick(event.state);
        if (event.picked) deliver(chatId, event.picked);
      }),
    [chatId, source],
  );

  const run = useCallback(
    (op: 'start' | 'done') => {
      setBusy(true);
      // The picked parts show as composer chips; a toast over the panel would freeze the page.
      void actions.pick(op).finally(() => setBusy(false));
    },
    [actions],
  );

  return { pick, busy, start: () => run('start'), done: () => run('done') };
}
