import type { LimitWait } from '../../../../shared/types/limit-wait';
import { trpc } from '../../trpc';

/** The tab's usage-limit wait, or null; kept current by useLimitWaitsSync. */
export function useLimitWait(subChatId: string): LimitWait | null {
  const { data } = trpc.limitWaits.list.useQuery(undefined, {
    staleTime: Number.POSITIVE_INFINITY,
    // Whether Frink holds the computer awake changes with the clock, so re-read while one waits.
    refetchInterval: (query) =>
      query.state.data?.some((wait) => wait.state === 'waiting') ? 60_000 : false,
  });
  return data?.find((wait) => wait.subChatId === subChatId) ?? null;
}
