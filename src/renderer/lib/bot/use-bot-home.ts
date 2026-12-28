import { useAtomValue, useSetAtom } from 'jotai';
import { useEffect, useRef } from 'react';
import type { BotHome } from '../../../shared/types/bot';
import { activeOverlayAtom } from '../atoms/agent-navigation-atoms';
import { useIsWindowInFront } from '../hooks/window-focus';
import { trpc } from '../trpc';
import { botHomeAtom, isBotPleasedAtom, noteBotHomeAtom } from './bot-chat';

const PLEASED_MS = 4000;

/** What was dropped or went wrong. */
const lostIn = (home: BotHome | null): string[] =>
  (home?.items ?? []).flatMap(({ id, state }) =>
    state === 'cancelled' || state === 'failed' ? [id] : [],
  );

/** It smiles for a moment when its work is over, unless some of that was dropped or went wrong. */
function useSmile(home: BotHome | null): void {
  const setPleased = useSetAtom(isBotPleasedAtom);
  const before = useRef(home);
  const status = home?.status;
  const latest = useRef(home);
  latest.current = home;
  useEffect(() => {
    if (status === 'working') before.current = latest.current;
    const lostBefore = lostIn(before.current);
    const isOver = before.current?.status === 'working' && status === 'idle';
    if (status !== 'working') before.current = latest.current;
    if (!isOver || lostIn(latest.current).some((id) => !lostBefore.includes(id))) return;
    setPleased(true);
    const timer = window.setTimeout(() => setPleased(false), PLEASED_MS);
    return () => {
      window.clearTimeout(timer);
      setPleased(false);
    };
  }, [status, setPleased]);
}

/** Keeps the bot up to date while its chat is open, and tells main what the person has seen. */
export function useBotHome(): void {
  const noteHome = useSetAtom(noteBotHomeAtom);
  trpc.bot.homeLive.useSubscription(undefined, { onData: noteHome });

  const home = useAtomValue(botHomeAtom);
  useSmile(home);
  const isCovered = useAtomValue(activeOverlayAtom) !== null;
  const isInFront = useIsWindowInFront() && !isCovered;
  const isUnread = home?.unread ?? false;
  const { mutate: markSeen } = trpc.bot.seen.useMutation();
  useEffect(() => {
    if (isInFront && isUnread) markSeen();
  }, [isInFront, isUnread, markSeen]);
}
