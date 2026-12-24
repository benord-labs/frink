import { useAtomValue } from 'jotai';
import { useEffect } from 'react';
import { activeOverlayAtom } from '../../atoms';
import { trpcClient } from '../../trpc';
import { watchSeen } from './watch-seen';

type ReportSeenInput = {
  subChatId: string;
  lastMessageId: string | undefined;
  /** The chat is the one on show in its pane. */
  isShown: boolean;
  isAtBottom: boolean;
};

/** Tells main how far the person has read a chat, once its end was on screen. */
export function useReportSeen(input: ReportSeenInput): void {
  const { subChatId, lastMessageId, isShown, isAtBottom } = input;
  const isEndOnScreen = useAtomValue(activeOverlayAtom) === null && isShown && isAtBottom;
  useEffect(() => {
    if (!isEndOnScreen || !lastMessageId) return;
    return watchSeen(() => {
      trpcClient.brief.seen.mutate({ subChatId, messageId: lastMessageId }).catch(() => undefined);
    });
  }, [subChatId, lastMessageId, isEndOnScreen]);
}
