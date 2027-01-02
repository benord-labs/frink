import { keepPreviousData } from '@tanstack/react-query';
import { useEffect, useMemo } from 'react';
import { BRIEF_CHANGED } from '../../../shared/types/brief';
import type { ChatPeek } from '../../../shared/types/brief/peek';
import { trpc } from '../trpc';

const LIVE_MS = 5_000;

/** The chats with these tabs as they stand, by tab. `isLive` keeps up with them while Frink is in
 * front; the others are read again when it comes back to the front. */
export function useChatPeeks(ids: string[], isLive: boolean): ReadonlyMap<string, ChatPeek> {
  const utils = trpc.useUtils();
  const enabled = ids.length > 0;
  const { data } = trpc.brief.peek.useQuery(
    { ids },
    {
      enabled,
      placeholderData: keepPreviousData,
      refetchInterval: isLive && LIVE_MS,
      refetchOnWindowFocus: true,
      staleTime: LIVE_MS,
    },
  );
  useEffect(() => {
    if (!enabled) return;
    return window.desktopApi?.on(BRIEF_CHANGED, () => void utils.brief.peek.invalidate({ ids }));
  }, [utils, enabled, ids]);
  return useMemo(() => new Map(data?.map((peek) => [peek.id, peek])), [data]);
}
