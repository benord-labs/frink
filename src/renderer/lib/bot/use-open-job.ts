import { useSetAtom } from 'jotai';
import { useEffect, useRef } from 'react';
import { toast } from 'sonner';
import type { BotItem } from '../../../shared/types/bot';
import { trpc } from '../trpc';
import { botPageAtom } from './bot-chat';

const CANT_OPEN = "Frink couldn't open that page. Try again.";

/** Shows the web page a job is on, beside the bot's chat. Opens nothing once that chat is left: a late
 * answer must not take the person away from where they are. */
export function useOpenJob(): (item: BotItem) => void {
  const utils = trpc.useUtils();
  const setPage = useSetAtom(botPageAtom);
  const isLeft = useRef(false);
  useEffect(() => {
    isLeft.current = false;
    return () => {
      isLeft.current = true;
    };
  }, []);
  return ({ id: itemId, subChatId }) => {
    if (!subChatId) return void toast.error(CANT_OPEN);
    utils.chats.getSubChat.fetch({ id: subChatId }).then(
      (subChat) => {
        if (isLeft.current) return;
        if (!subChat?.chat) return void toast.error(CANT_OPEN);
        setPage({ chatId: subChat.chat.id, itemId });
      },
      () => {
        if (!isLeft.current) toast.error(CANT_OPEN);
      },
    );
  };
}
