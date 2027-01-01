import { useEffect, useState } from 'react';

/** Longer than a double tap, shorter than it takes to read anything. */
const SETTLES_MS = 500;

/** False for half a second after `what` changes: a second tap on what stood there is no yes to this.
 * `fromStart` also counts its first `what` as settled, for what took no other's place. */
export function useSettled(what: string, fromStart = false) {
  const [settled, setSettled] = useState(fromStart ? what : null);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(what), SETTLES_MS);
    return () => clearTimeout(timer);
  }, [what]);
  return settled === what;
}
