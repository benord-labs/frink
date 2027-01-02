import { useSetAtom } from 'jotai';
import { useEffect } from 'react';
import { splitViewAtom } from '@/lib/atoms';
import { trpc } from '@/lib/trpc';

/** Takes a chat main deleted by itself out of the sidebar and off the screen. */
export function useDeletedChatsSync(): void {
  const utils = trpc.useUtils();
  const setSplitView = useSetAtom(splitViewAtom);

  useEffect(
    () =>
      window.desktopApi?.on('chats:deleted', (data) => {
        // SAFETY: main sends only this payload on this channel.
        const { chatId } = data as { chatId: string };
        setSplitView((view) => ({
          ...view,
          chatIds: view.chatIds.map((id) => (id === chatId ? null : id)),
        }));
        void utils.chats.invalidate();
      }),
    [utils, setSplitView],
  );
}
