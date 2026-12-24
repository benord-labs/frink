import { useEffect, useRef } from 'react';
import type { RecapState } from './use-recap';

/** Drops the word that a catch-up failed once a newer one is finished. */
export function useDropOldFailure({ recap, clearFailure }: RecapState): void {
  const finished = recap && !recap.writing ? recap.id : null;
  const last = useRef(finished);
  useEffect(() => {
    // One that fails part way brings the one before it back, which is not newer.
    if (!finished || finished === last.current) return;
    last.current = finished;
    clearFailure();
  }, [finished, clearFailure]);
}
