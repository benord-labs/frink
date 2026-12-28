import { useSetAtom, useStore } from 'jotai';
import { useEffect, useRef } from 'react';
import { toast } from 'sonner';
import type { BotItem } from '../../../shared/types/bot';
import { activeOverlayAtom } from '../atoms/agent-navigation-atoms';
import { trpc } from '../trpc';
import { botPageAtom } from './bot-chat';

const CANT_OPEN = "Frink couldn't open that page. Try again.";

/** Shows the web page a job is on, beside the bot's chat. Does nothing once that chat is left, or while
 * Settings covers it: a late answer must not take the person away from where they are. */
export function useOpenJob(): (item: BotItem) => void {
  const utils = trpc.useUtils();
  const setPage = useSetAtom(botPageAtom);
  const store = useStore();
  const isGone = useRef(false);
  useEffect(() => {
    isGone.current = false;
    return () => {
      isGone.current = true;
    };
  }, []);
  const isLeft = (): boolean => isGone.current || store.get(activeOverlayAtom) !== null;
  return ({ id: itemId, subChatId }) => {
    if (!subChatId) return void toast.error(CANT_OPEN);
    utils.chats.getSubChat.fetch({ id: subChatId }).then(
      (subChat) => {
        if (isLeft()) return;
        if (!subChat?.chat) return void toast.error(CANT_OPEN);
        setPage({ chatId: subChat.chat.id, itemId });
      },
      () => {
        if (!isLeft()) toast.error(CANT_OPEN);
      },
    );
  };
}
