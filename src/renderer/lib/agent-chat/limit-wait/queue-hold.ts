import { LIMIT_WAITS_CHANGED } from '../../../../shared/types/limit-wait';
import type { trpc } from '../../trpc';

/** No event marks a reset passing, so a held queue looks again this often. Exported for tests. */
export const LIMIT_HOLD_RECHECK_MS = 60_000;

type TrpcUtils = Pick<ReturnType<typeof trpc.useUtils>, 'client'>;

/** Keeps messages queued before a chat stopped at its usage limit until the chat has carried on or
 * the limit is over. `recheck` runs whenever a held queue may be free. */
export function createQueueLimitHold(utils: { current: TrpcUtils }, recheck: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  const unsubscribe = window.desktopApi?.on?.(LIMIT_WAITS_CHANGED, recheck);
  return {
    async sendUnlessHeld(subChatId: string, queuedAt: Date, send: () => Promise<void>) {
      // Asked of main, never a cached list: the turn that just ended may still be recording its wait.
      const held = await utils.current.client.limitWaits.holdsQueued
        .query({ subChatId, queuedAt: queuedAt.getTime() })
        .catch(() => true);
      if (disposed) return;
      if (!held) return send();
      clearTimeout(timer);
      timer = setTimeout(recheck, LIMIT_HOLD_RECHECK_MS);
    },
    dispose() {
      disposed = true;
      clearTimeout(timer);
      unsubscribe?.();
    },
  };
}
