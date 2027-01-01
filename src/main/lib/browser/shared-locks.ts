import type { BrowserCdp } from './types';

/** How long a page may take to answer. Showing it again waits for that. */
const ANSWER_MS = 1_000;

/** A page learns its own client id from a lock only it asks for. */
const USES_LOCKS = `(async () => {
  const own = String(Math.random());
  return navigator.locks.request(own, async () => {
    const { held, pending } = await navigator.locks.query();
    const { clientId } = held.find((lock) => lock.name === own);
    return [...held, ...pending].some((lock) => lock.clientId === clientId && lock.name !== own);
  });
})()`;

/** Whether the page holds or awaits a Web Lock, as sites do to share one tab's live connection:
 * frozen, it would cut off their other tabs. Throws when the page does not answer in time. */
export async function usesSharedLocks(cdp: BrowserCdp): Promise<boolean> {
  const script = { expression: USES_LOCKS, awaitPromise: true, returnByValue: true };
  const { result } = await cdp.send<{ result: { value?: boolean } }>(
    'Runtime.evaluate',
    script,
    undefined,
    ANSWER_MS,
  );
  return result.value === true;
}
