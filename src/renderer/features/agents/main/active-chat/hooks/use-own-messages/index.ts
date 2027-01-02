import { atom, useAtomValue, useStore } from 'jotai';
import { type RefObject, useEffect, useEffectEvent, useMemo, useState } from 'react';
import { messageReveal, revealedCardAtom } from '@/lib/agent-chat/agents/reveal-card';
import { customHotkeysAtom } from '@/lib/atoms';
import { getResolvedHotkey, toPlatformHotkey } from '@/lib/hotkeys';
import { matchesHotkey } from '@/lib/hotkeys/match-hotkey';
import { trpc } from '@/lib/trpc';
import { isMacOS } from '@/lib/utils/platform';
import { chatOwnsKeyboardShortcuts } from '@/lib/work-queue/chat-owns-keyboard-shortcuts';
import {
  type OwnMessageLine,
  ownMessageLine,
} from '../../../../../../../shared/lib/own-message-line';
import {
  messageAtomFamily,
  userMessageIdsForSubChatAtomFamily,
} from '../../../../stores/message-store';

/** A message this far under the top edge counts as the one being read. */
const READING_LINE_PX = 48;

/** Your messages among the loaded ones, oldest first. */
function useLoaded(subChatId: string) {
  const ids = useAtomValue(userMessageIdsForSubChatAtomFamily(subChatId));
  const lines = useAtomValue(
    useMemo(
      () =>
        atom((get) =>
          ids.flatMap((id): OwnMessageLine[] => {
            const message = get(messageAtomFamily(id));
            const text = message?.parts?.flatMap((part) => (part.type === 'text' ? part.text : []));
            const line = message && ownMessageLine(text?.join('\n') ?? '', message.metadata);
            return line ? [{ id, line }] : [];
          }),
        ),
      [ids],
    ),
  );
  return { ids, lines };
}

/** Your loaded messages on the page with how far under the top edge each turn starts, newest first.
 * The page is searched once: a search per message made every scroll frame of a long chat slow. */
function* turnsFromNewest(container: HTMLElement) {
  const top = container.getBoundingClientRect().top;
  const found = [...container.querySelectorAll<HTMLElement>('[data-user-message-id]')];
  for (const message of found.reverse()) {
    const turn = message.parentElement;
    const id = message.dataset.userMessageId;
    if (turn && id) yield { id, offset: turn.getBoundingClientRect().top - top };
  }
}

/** The message whose turn is under the top edge, followed as the chat scrolls. */
function useReading(container: RefObject<HTMLElement | null>, lines: OwnMessageLine[]) {
  const [reading, setReading] = useState<string | null>(null);
  const find = useEffectEvent(() => {
    const view = container.current;
    if (!view) return;
    const own = new Set(lines.map(({ id }) => id));
    for (const { id, offset } of turnsFromNewest(view)) {
      if (offset <= READING_LINE_PX && own.has(id)) return setReading(id);
    }
    setReading(lines[0]?.id ?? null);
  });
  useEffect(() => {
    const view = container.current;
    if (!view) return;
    let frame = 0;
    const onScroll = () => {
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        find();
      });
    };
    onScroll();
    view.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      view.removeEventListener('scroll', onScroll);
    };
  }, [container, lines]);
  return reading;
}

type Options = {
  subChatId: string;
  container: RefObject<HTMLElement | null>;
  /** Messages older than the loaded ones exist; they are listed once asked for. */
  hasOlder: boolean;
  /** This chat is the one the keyboard is for. */
  hasKeyboard: boolean;
  scrollToEnd: () => void;
};

/** A person's own messages in the whole chat, the one being read, and the ways to go to another. */
export function useOwnMessages({
  subChatId,
  container,
  hasOlder,
  hasKeyboard,
  scrollToEnd,
}: Options) {
  const store = useStore();
  const { ids, lines: loaded } = useLoaded(subChatId);
  const reading = useReading(container, loaded);
  // Read only when it is wanted: on a very long chat it takes the database a tenth of a second.
  const [wantsOlder, setWantsOlder] = useState(false);
  const input = { subChatId };
  const stored = trpc.chats.getOwnMessages.useQuery(input, { enabled: wantsOlder && hasOlder });
  const utils = trpc.useUtils();

  const withOlder = (all: OwnMessageLine[]): OwnMessageLine[] => {
    const known = new Set(ids);
    const firstLoaded = all.findIndex(({ id }) => known.has(id));
    return [...(firstLoaded < 0 ? all : all.slice(0, firstLoaded)), ...loaded];
  };

  const goTo = (id: string) => store.set(revealedCardAtom, messageReveal(id, subChatId));

  const step = async (by: -1 | 1) => {
    const view = container.current;
    // After a long run of the agent's own, none of the loaded messages may be yours: back then goes
    // to your newest older one.
    if (!view || (!reading && loaded.length > 0)) return;
    const at = loaded.findIndex(({ id }) => id === reading);
    // Partway down a reply, back means its own question first.
    const turn = [...turnsFromNewest(view)].find(({ id }) => id === reading);
    const isPartway = (turn?.offset ?? 0) < -READING_LINE_PX;
    // Above all of yours, on comes to the first of them, which may still be far below.
    const isAhead = (turn?.offset ?? 0) > Math.max(READING_LINE_PX, view.clientHeight / 2);
    const next = (by === -1 ? isPartway : isAhead) ? loaded[at] : loaded[at + by];
    if (next) return goTo(next.id);
    if (by === 1) return scrollToEnd();
    if (!hasOlder) return;
    const older = withOlder(await utils.chats.getOwnMessages.fetch(input));
    const before = older[older.length - loaded.length - 1];
    if (before) goTo(before.id);
  };

  const onKeyDown = useEffectEvent((e: KeyboardEvent) => {
    const config = store.get(customHotkeysAtom);
    const pressed = (action: 'previous-own-message' | 'next-own-message') => {
      const hotkey = getResolvedHotkey(action, config);
      return !!hotkey && matchesHotkey(e, toPlatformHotkey(hotkey, isMacOS()));
    };
    const by = pressed('previous-own-message') ? -1 : pressed('next-own-message') ? 1 : null;
    if (!by || !chatOwnsKeyboardShortcuts(container.current)) return;
    e.preventDefault();
    e.stopPropagation();
    void step(by);
  });
  useEffect(() => {
    if (!hasKeyboard) return;
    const listener = (e: KeyboardEvent) => onKeyDown(e);
    window.addEventListener('keydown', listener, true);
    return () => window.removeEventListener('keydown', listener, true);
  }, [hasKeyboard]);

  const lines = stored.data && hasOlder ? withOlder(stored.data) : loaded;
  return {
    lines,
    isLoadingOlder: hasOlder && !stored.data && !stored.isError,
    reading: loaded.length === 0 ? (lines.at(-1)?.id ?? null) : reading,
    goTo,
    wantOlder: () => {
      setWantsOlder(true);
      if (stored.isError) void stored.refetch();
    },
  };
}
