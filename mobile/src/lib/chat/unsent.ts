import type { KeyValue } from '../computer-store';
import { readUnsent, saveUnsent } from '../last-chat';
import {
  changePending,
  markFailed,
  onPendingChange,
  unsentMessages,
  type PendingEntry,
} from './pending';

/** Why a message still on its way when the app closed is shown as not delivered. */
const CLOSED = 'Frink closed before this was delivered.';

/** Puts back what never reached a computer still paired. Its id is kept, so sending it again after
 *  all is never a second message. */
function restore(saved: Record<string, PendingEntry[]>, deviceIds: string[]) {
  for (const [key, entries] of Object.entries(saved)) {
    if (!deviceIds.includes(key.split('\n')[0])) continue;
    changePending(key, (now) => {
      const missing = entries.filter(({ id }) => !now.some((entry) => entry.id === id));
      const failed = missing.flatMap((entry) =>
        entry.state === 'failed' ? [entry] : markFailed([entry], entry.id, CLOSED),
      );
      return failed.length ? [...failed, ...now] : now;
    });
  }
}

/** Keeps messages the computer hasn't taken for when iOS ends the app, until told to stop. */
export function keepUnsent(store: KeyValue, deviceIds: string[]): () => void {
  let stopped = false;
  let written: string | undefined;
  let queue = readUnsent(store).then((saved) => {
    written = JSON.stringify(saved);
    restore(saved, deviceIds);
    save();
  });
  function save() {
    queue = queue
      .then(async () => {
        const next = JSON.stringify(unsentMessages());
        if (stopped || next === written) return;
        await saveUnsent(store, next);
        written = next;
      })
      // Best effort: they are still shown until the app ends.
      .catch(() => undefined);
  }
  const unsubscribe = onPendingChange(save);
  return () => {
    stopped = true;
    unsubscribe();
  };
}
