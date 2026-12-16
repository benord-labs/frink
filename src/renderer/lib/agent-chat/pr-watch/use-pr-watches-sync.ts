import { useSetAtom } from 'jotai';
import { useEffect } from 'react';
import { trpc } from '@/lib/trpc';
import { type PrWatch, prWatchesByChatAtom } from './store';

/** Keeps the sidebar's watch map current: reads the list, and refetches when main reports a
 *  change, so every window shows the same state. Mounted once at the app root. */
export function usePrWatchesSync(): void {
  const utils = trpc.useUtils();
  const setWatches = useSetAtom(prWatchesByChatAtom);
  const { data } = trpc.chats.listPrWatches.useQuery(undefined, {
    staleTime: Number.POSITIVE_INFINITY,
  });

  useEffect(() => {
    // Rows are oldest first, so a chat's newest watch wins.
    setWatches(new Map((data ?? []).map((watch): [string, PrWatch] => [watch.chatId, watch])));
  }, [data, setWatches]);

  useEffect(
    () =>
      window.desktopApi?.on('pr-watch:changed', () => {
        void utils.chats.listPrWatches.invalidate();
        void utils.chats.getPrAutoWatch.invalidate();
      }),
    [utils],
  );
}
