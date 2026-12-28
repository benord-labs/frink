import { useSetAtom } from 'jotai';
import { useCallback } from 'react';
import { toast } from 'sonner';
import { openSidePanelTabAtom } from '../atoms/side-panel-dock';
import { trpc } from '../trpc';

/** Opens the chat a job ran in; with `page`, also the web page it is on. */
export type OpenJob = (subChatId: string, page?: 'page') => void;

export function useOpenJob(onOpenChat: (chatId: string) => void): OpenJob {
  const utils = trpc.useUtils();
  const openPanel = useSetAtom(openSidePanelTabAtom);
  return useCallback(
    (subChatId, page) => {
      utils.chats.getSubChat.fetch({ id: subChatId }).then(
        (subChat) => {
          if (!subChat?.chat) return void toast.error('That chat is no longer in Frink.');
          onOpenChat(subChat.chat.id);
          if (page) openPanel({ chatId: subChat.chat.id, tab: 'browser' });
        },
        () => toast.error("Frink couldn't open that chat. Try again."),
      );
    },
    [utils, onOpenChat, openPanel],
  );
}
