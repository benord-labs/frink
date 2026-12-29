import { useIsFocused } from '@react-navigation/native';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { queueOf } from '@frink/shared/lib/bot/queue';
import { knownBotProfile } from '@frink/shared/types/bot';
import type { MobileChatDetail } from '@frink/shared/types/remote/mobile';
import type { MobileBotHome } from '@frink/shared/types/remote/mobile-bot';
import { useConnection, useResource } from '../../../lib/connection';
import { useOverview } from '../../../lib/overview';
import type { BotMood } from '../../../ui/BotCharacter';
import { tell } from '../../../ui/tell';
import { openOn, waitsFor } from './turns';

/** How long it stays pleased with a job that went well. */
const PLEASED_MS = 2_500;

const isDone = (home: MobileBotHome) =>
  home.items.flatMap(({ id, state }) => (state === 'done' ? [id] : []));

/** True for a moment after a job ends well while this chat is open. */
function usePleased(home: MobileBotHome | undefined): boolean {
  const known = useRef<Set<string> | null>(null);
  const [pleased, setPleased] = useState(false);
  useEffect(() => {
    if (!home) return;
    const done = isDone(home);
    if (known.current && done.some((id) => !known.current!.has(id))) setPleased(true);
    known.current = new Set(done);
  }, [home]);
  useEffect(() => {
    if (!pleased) return;
    const timer = setTimeout(() => setPleased(false), PLEASED_MS);
    return () => clearTimeout(timer);
  }, [pleased]);
  return pleased;
}

/** Tells the computer that somebody looks at this chat, which clears its dots and saves an alert. */
function useSeen(home: MobileBotHome | undefined, readAt: number | undefined, seen: () => void) {
  const { request } = useConnection();
  const focused = useIsFocused();
  const told = useRef<string | null>(null);
  // An ask the computer has seen is news here still.
  const asks = home?.items
    .filter(({ state }) => state === 'waiting' || state === 'needs_you')
    .map(({ id, state, at }) => `${id}:${state}:${at}`)
    .join();
  useEffect(() => {
    if (!home || !focused || AppState.currentState !== 'active') return;
    if (!home.unread && asks === (told.current ?? '')) return;
    const before = told.current;
    told.current = asks ?? '';
    request({ type: 'botSeen' }).then(seen, () => (told.current = before));
  }, [asks, home?.unread, focused, readAt]);
}

/** What to bring into view. `isAsked` is a tap on its face, which goes there wherever the reader is. */
type Jump = { id: string; isAsked: boolean };

/** Its work stands where it began, which can be far above the newest message, so the chat opens on
 * what it was opened for. */
function useJump(home: MobileBotHome | undefined, botItem: string | null | undefined) {
  const [jump, setJump] = useState<Jump | null>(null);
  const opened = useRef(false);
  useEffect(() => {
    if (!home || opened.current) return;
    opened.current = true;
    const id = openOn(home, botItem);
    if (id) setJump({ id, isAsked: false });
  }, [home]);
  return { jump, setJump };
}

type Row = NonNullable<ReturnType<typeof useOverview>['data']>['bot'];

/** Who it is, from whatever knows it first, or null where nothing does yet. */
function useLook(home: MobileBotHome | undefined, row: Row, chat: MobileChatDetail | undefined) {
  const profile = home?.profile ?? row?.profile ?? chat?.bot;
  return useMemo(() => (profile ? knownBotProfile(profile) : null), [profile]);
}

function moodOf(status: BotMood, isReplying: boolean, pleased: boolean): BotMood {
  // The chat itself knows first that a reply began.
  if (isReplying && (status === 'idle' || status === 'asleep')) return 'working';
  return status === 'idle' && pleased ? 'done' : status;
}

/** The bot's side of its chat, or null in every other chat. */
export function useBotChat(
  chatId: string,
  chat: MobileChatDetail | undefined,
  // `bot` is a chat its row just made, which nothing else knows of yet.
  { bot: opened = false, botItem }: { bot?: boolean; botItem?: string | null },
) {
  const overview = useOverview();
  const { request } = useConnection();
  const [hops, setHops] = useState(0);
  const row = overview.data?.bot;
  // The chat says so itself, as it can be here long before the overview.
  const isBot = opened || !!chat?.bot || row?.chatId === chatId;
  const resource = useResource({ type: 'botHome' }, { enabled: isBot });
  const { data: home, refresh } = resource;
  const pleased = usePleased(home);
  // One kept from an earlier visit says nothing of what is new, and "seen" would hide that.
  const kept = useRef(resource.updatedAt);
  const fresh = resource.updatedAt === kept.current ? undefined : home;
  const { jump, setJump } = useJump(fresh, botItem);
  useSeen(fresh, resource.updatedAt, overview.refresh);
  const latest = useRef(home);
  latest.current = home;
  const look = useLook(home, row, chat);
  if (!isBot || !look) return null;
  const status = home?.status ?? row?.status ?? 'idle';
  const wake = async () => {
    try {
      await request({ type: 'botWake' });
      refresh();
    } catch (error) {
      tell('Still asleep', error instanceof Error ? error.message : '');
    }
  };
  return {
    home,
    /** What it has not started yet, the next one first. */
    queue: queueOf(home?.items),
    look,
    mood: moodOf(status, chat?.activity === 'running', pleased),
    hops,
    refresh,
    jump,
    /** Tapping it says hi, wakes it, and shows what it needs. */
    poke: () => {
      setHops((count) => count + 1);
      const ask = latest.current && waitsFor(latest.current);
      if (ask) setJump({ id: ask, isAsked: true });
      if (status !== 'asleep') return;
      void wake();
    },
  };
}
export type BotChat = NonNullable<ReturnType<typeof useBotChat>>;
