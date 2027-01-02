import { useMemo } from 'react';
import { chatMention } from '../../../shared/lib/mentions/parse-mention';
import { trpc } from '../trpc';
import { matchesMultiWordSearch } from './agents-file-mention-search-helpers';
import type { FileMentionOption } from './agents-mentions-types';

/** Before anything is typed: a few below the menu's other kinds, more where chats are all there is. */
const RECENT = 3;
const RECENT_ALONE = 5;
const MATCHES = 20;

/** The person's other chats as rows of the @ menu, the last used first: a few before anything is
 * typed, then those whose name holds every word. */
export function useChatMentions({
  isOpen,
  searchText,
  chatId,
  chatsOnly,
}: {
  isOpen: boolean;
  searchText: string;
  /** The chat being written in, which is not offered. */
  chatId: string | undefined;
  /** Whether the menu has nothing else. */
  chatsOnly: boolean;
}): { hasChats: boolean; options: FileMentionOption[] } {
  const { data } = trpc.chats.listLinkable.useQuery(undefined, {
    enabled: isOpen,
    staleTime: 5_000,
  });
  return useMemo(() => {
    const others = (data ?? []).filter((chat) => chat.chatId !== chatId);
    const words = searchText.trim().toLowerCase();
    const found = words
      ? others.filter(({ name }) => matchesMultiWordSearch(name, words)).slice(0, MATCHES)
      : others.slice(0, chatsOnly ? RECENT_ALONE : RECENT);
    const options = found.map((chat) => ({
      ...chatMention(chat),
      // Its tab's id, which says nothing on hover.
      path: '',
      truncatedPath: chat.project ?? undefined,
    }));
    return { hasChats: others.length > 0, options };
  }, [data, chatId, searchText, chatsOnly]);
}
