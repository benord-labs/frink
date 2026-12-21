import { useStore } from 'jotai';
import { useEffect } from 'react';
import { retriedTranscript } from '../../../../shared/lib/limit-wait';
import { LIMIT_WAITS_CHANGED, LimitWaitsChangedPayload } from '../../../../shared/types/limit-wait';
import { trpc } from '../../trpc';
import { isDesktopApp } from '../../utils/platform';

/** Keeps every window's usage-limit rows current. A carry-on main started clears the tab's stale
 * Retry; a Retry carry-on drops the failed reply it replaced and notes its prompt, as main did. */
export function useLimitWaitsSync(): void {
  const store = useStore();
  const utils = trpc.useUtils();
  useEffect(() => {
    if (!isDesktopApp() || !window.desktopApi?.on) return;
    return window.desktopApi.on(LIMIT_WAITS_CHANGED, (data) => {
      void utils.limitWaits.list.invalidate();
      const payload = LimitWaitsChangedPayload.safeParse(data);
      const { subChatId, carriedOn } = payload.success ? payload.data : {};
      if (!subChatId || !carriedOn) return;
      // Deferred: the barrel carries the whole chat surface, which App loads lazily.
      void import('@/features/agents').then(({ agentChatStore, pendingChatRetryAtomFamily }) => {
        store.set(pendingChatRetryAtomFamily(subChatId), null);
        const chat = agentChatStore.get(subChatId);
        const { retry } = carriedOn;
        if (chat && retry) chat.messages = retriedTranscript(chat.messages, retry);
      });
    });
  }, [store, utils]);
}
