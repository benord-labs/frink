import { useAtomValue } from 'jotai';
import { type ReactElement, useState } from 'react';
import { BotSidebarRow } from '@/features/bot';
import { botChatAtom, botHomeAtom, botMoodAtom } from '@/lib/bot/bot-chat';
import { useOpenBot } from '@/lib/bot/use-open-bot';
import { trpc } from '@/lib/trpc';
import { BOT_PROFILE, type BotSummary, knownBotProfile } from '../../../../../../shared/types/bot';

type Props = {
  /** The chat in front; null while something else is. */
  openChatId: string | null;
  onOpenChat: (chatId: string) => void;
};

/** The bot's chat, right under New Chat, with how the bot is doing. */
export function BotNavRow({ openChatId, onOpenChat }: Props): ReactElement {
  const [summary, setSummary] = useState<BotSummary | null>(null);
  trpc.bot.summaryLive.useSubscription(undefined, { onData: setSummary });
  const known = useAtomValue(botChatAtom);
  const open = useOpenBot(onOpenChat);
  const isActive = known !== null && openChatId === known.chatId;
  // Its open chat shows its face too, and the two never differ.
  const hasBigFace = useAtomValue(botHomeAtom) !== null && isActive;
  const mood = useAtomValue(botMoodAtom);
  const profile = summary?.profile ?? known?.profile ?? BOT_PROFILE;
  return (
    <BotSidebarRow
      profile={knownBotProfile(profile)}
      mood={hasBigFace ? mood : (summary?.status ?? 'idle')}
      hasNews={summary?.unread ?? false}
      isActive={isActive}
      onClick={open}
    />
  );
}
