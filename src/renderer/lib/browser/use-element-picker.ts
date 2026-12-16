import { useCallback, useEffect, useState } from 'react';
import type { BrowserPickState } from '../../../shared/types/browser';
import { trpcClient } from '../trpc';
import type { BrowserActions } from './browser-actions';

/** Starts a feed of the chat's picker state (null when not picking); returns the stop function. */
export type PickStateSource = (
  chatId: string,
  onState: (state: BrowserPickState | null) => void,
) => () => void;

const trpcPickState: PickStateSource = (chatId, onState) => {
  const subscription = trpcClient.browser.pickState.subscribe(
    { chatId },
    { onData: onState, onError: () => onState(null) },
  );
  return () => subscription.unsubscribe();
};

export type ElementPicker = {
  /** Main's picker state; null when not picking. */
  pick: BrowserPickState | null;
  /** A start, done or cancel is on its way to main. */
  busy: boolean;
  start: () => void;
  done: () => void;
  cancel: () => void;
};

/** The toolbar's element picker. Main owns the state, so Esc in the page or a navigation that
 * ends the pick shows here too; Esc in the app cancels as well. */
export function useElementPicker(
  chatId: string,
  actions: Pick<BrowserActions, 'pick'>,
  source: PickStateSource = trpcPickState,
): ElementPicker {
  const [pick, setPick] = useState<BrowserPickState | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => source(chatId, setPick), [chatId, source]);

  const run = useCallback(
    (op: 'start' | 'done' | 'cancel') => {
      setBusy(true);
      // The picked elements show as composer chips; a toast over the panel would freeze the page.
      void actions.pick(op).finally(() => setBusy(false));
    },
    [actions],
  );

  const picking = pick !== null;
  useEffect(() => {
    if (!picking) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') run('cancel');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [picking, run]);

  return {
    pick,
    busy,
    start: () => run('start'),
    done: () => run('done'),
    cancel: () => run('cancel'),
  };
}
