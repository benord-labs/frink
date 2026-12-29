import { useAtomValue } from 'jotai';
import { useMemo } from 'react';
import { queueOf, type QueuedJob } from '../../../shared/lib/bot/queue';
import { botHomeAtom, useBotLook } from './bot-chat';

const NOTHING: QueuedJob[] = [];

/** What the bot has yet to start, the next one first. Empty in any chat but its own. */
export function useBotQueue(chatId: string): QueuedJob[] {
  const isBot = useBotLook(chatId) !== null;
  const items = useAtomValue(botHomeAtom)?.items;
  return useMemo(() => (isBot && items ? queueOf(items) : NOTHING), [isBot, items]);
}
