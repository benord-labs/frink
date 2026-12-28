import { useSetAtom, useStore } from 'jotai';
import { useCallback, useRef } from 'react';
import { toast } from 'sonner';
import { trpcClient } from '../trpc';
import { botChatAtom, noteBotHomeAtom } from './bot-chat';

/** Opens the bot's chat with `show`: at once when it is known, else as soon as main has made it. */
export function useOpenBot(show: (chatId: string) => void): () => void {
  const store = useStore();
  const noteHome = useSetAtom(noteBotHomeAtom);
  const latest = useRef(show);
  latest.current = show;
  return useCallback(() => {
    const known = store.get(botChatAtom)?.chatId;
    if (known) latest.current(known);
    trpcClient.bot.home.query().then(
      (home) => {
        noteHome(home);
        if (home.chatId !== known) latest.current(home.chatId);
      },
      () => {
        if (!known) toast.error("Frink couldn't open the bot. Try again.");
      },
    );
  }, [store, noteHome]);
}
