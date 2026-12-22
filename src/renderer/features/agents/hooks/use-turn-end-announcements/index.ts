import { useCallback, useEffect, useRef } from 'react';
import { turnEndedSchema } from '../../../../../shared/types/turn-ended';
import { deferUntilWaitOver, useWakeHoldSync } from '../../../../lib/stores/use-wake-hold-sync';
import { trpcClient } from '../../../../lib/trpc';
import { announceTurnEnd } from '../../lib/create-agent-chat';
import { useDesktopNotifications } from '../use-desktop-notifications';

/** The conversation may never have been opened here, so its name comes from main. */
async function readName(subChatId: string): Promise<string> {
  const subChat = await trpcClient.chats.getSubChat.query({ id: subChatId }).catch(() => null);
  return subChat?.name ?? '';
}

/**
 * Announces the turns no Chat in this window sees finish: those main starts itself (a phone
 * message, a pull request update) and those whose window reloaded. Mounted once at the app root.
 */
export function useTurnEndAnnouncements(): void {
  const { notifyAgentComplete } = useDesktopNotifications();
  // Read at the turn's end, so a wait announced later still follows the current setting.
  const notifyRef = useRef(notifyAgentComplete);
  notifyRef.current = notifyAgentComplete;

  const announce = useCallback(
    (turn: { chatId: string; subChatId: string; flow?: boolean }, failed: boolean) => {
      const notifyComplete = (subChatId: string) =>
        void readName(subChatId).then((name) => notifyRef.current(name));
      announceTurnEnd({ ...turn, notifyComplete }, failed);
    },
    [],
  );
  useWakeHoldSync(announce);

  useEffect(
    () =>
      window.desktopApi?.on('socket:turn-ended', (data) => {
        const turn = turnEndedSchema.safeParse(data).data;
        if (!turn) return;
        const { held, failed, ...ended } = turn;
        if (held) deferUntilWaitOver(ended.subChatId, (died) => announce(ended, died));
        else announce(ended, failed);
      }),
    [announce],
  );
}
