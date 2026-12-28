import { useAtomValue } from 'jotai';
import { useState } from 'react';
import { BOT_PROFILE, type BotSummary, knownBotProfile } from '../../../../shared/types/bot';
import { trpc } from '../../trpc';
import { botChatAtom } from '../bot-chat';

/** How the bot is doing, null until main has said so, and its look, which is kept from last time. */
export function useBotSummary() {
  const [summary, setSummary] = useState<BotSummary | null>(null);
  trpc.bot.summaryLive.useSubscription(undefined, { onData: setSummary });
  const known = useAtomValue(botChatAtom);
  return { summary, profile: knownBotProfile(summary?.profile ?? known?.profile ?? BOT_PROFILE) };
}
