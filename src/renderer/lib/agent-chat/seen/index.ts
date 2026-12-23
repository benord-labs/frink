import { useAtomValue } from 'jotai';
import { useEffect } from 'react';
import { activeOverlayAtom } from '../../atoms';
import { trpcClient } from '../../trpc';

/** The end of a chat has to be in front of the person this long before an input means they saw it. */
const SETTLE_MS = 2_000;
const REPORT_EVERY_MS = 3_000;
const INPUTS = ['pointermove', 'pointerdown', 'wheel', 'keydown'] as const;

type ReportSeenInput = {
  subChatId: string;
  lastMessageId: string | undefined;
  /** The chat is the one on show in its pane. */
  isShown: boolean;
  isAtBottom: boolean;
};

/** Tells main how far the person has read a chat. Being open is not enough: people walk away with a
 * chat in front of them, so it takes an input from them while its end is on screen. */
export function useReportSeen(input: ReportSeenInput): void {
  const { subChatId, lastMessageId, isShown, isAtBottom } = input;
  const isEndOnScreen = useAtomValue(activeOverlayAtom) === null && isShown && isAtBottom;
  useEffect(() => {
    if (!isEndOnScreen || !lastMessageId) return;
    let settledAt = Date.now() + SETTLE_MS;
    let nextAt = 0;
    const settle = () => {
      settledAt = Date.now() + SETTLE_MS;
    };
    const report = ({ type }: Event) => {
      const now = Date.now();
      if (!document.hasFocus()) return settle();
      // A press can leave the chat, so it never waits for the next turn.
      if (now < settledAt || (now < nextAt && type !== 'pointerdown')) return;
      nextAt = now + REPORT_EVERY_MS;
      trpcClient.brief.seen.mutate({ subChatId, messageId: lastMessageId }).catch(() => undefined);
    };
    const options = { capture: true, passive: true };
    window.addEventListener('focus', settle);
    for (const name of INPUTS) window.addEventListener(name, report, options);
    return () => {
      window.removeEventListener('focus', settle);
      for (const name of INPUTS) window.removeEventListener(name, report, options);
    };
  }, [subChatId, lastMessageId, isEndOnScreen]);
}
