import { useSetAtom } from 'jotai';
import { useEffect, useMemo } from 'react';
import { BRIEF_CHANGED, type BriefRow } from '../../../../shared/types/brief';
import { trpc } from '../../trpc';
import { chatAsksAtom } from '.';

const LIVE_MS = 20_000;

/** The newest question of each chat. A plan, a permission or a pull request has its own sign. */
export function asksByChat(needs: readonly BriefRow[]): ReadonlyMap<string, string> {
  const asks = new Map<string, string>();
  for (const { chatId, kind, title } of needs) {
    if (!chatId || asks.has(chatId) || (kind !== 'ask' && kind !== 'question')) continue;
    asks.set(chatId, title);
  }
  return asks;
}

/** Keeps what the chats ask in step with the brief, so both list the same questions. Read again
 * whenever a chat starts or stops working. */
export function useChatAsks(working: ReadonlySet<string>): ReadonlyMap<string, string> {
  const utils = trpc.useUtils();
  const setAsks = useSetAtom(chatAsksAtom);
  const { data } = trpc.brief.needs.useQuery(undefined, {
    refetchInterval: LIVE_MS,
    refetchOnWindowFocus: true,
  });
  const asks = useMemo(() => asksByChat(data ?? []), [data]);
  useEffect(() => setAsks(asks), [asks, setAsks]);
  useEffect(() => void utils.brief.needs.invalidate(), [working, utils]);
  useEffect(
    () => window.desktopApi?.on(BRIEF_CHANGED, () => void utils.brief.needs.invalidate()),
    [utils],
  );
  return asks;
}
