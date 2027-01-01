import { useAtomValue } from 'jotai';
import type { ReactElement } from 'react';
import { BotSidebarRow } from '@/features/bot';
import { botChatAtom, botHomeAtom, botMoodAtom } from '@/lib/bot/bot-chat';
import { useBotSummary } from '@/lib/bot/use-bot-summary';
import { useOpenBot } from '@/lib/bot/use-open-bot';

type Props = {
  /** The chat in front; null while something else is. */
  openChatId: string | null;
  onOpenChat: (chatId: string) => void;
};

/** The bot's chat, right under New Chat, with how the bot is doing. */
export function BotNavRow({ openChatId, onOpenChat }: Props): ReactElement {
  const { summary, profile } = useBotSummary();
  const known = useAtomValue(botChatAtom);
  const open = useOpenBot(onOpenChat);
  const isActive = known !== null && openChatId === known.chatId;
  // Its open chat shows its face too, and the two never differ.
  const home = useAtomValue(botHomeAtom);
  const hasBigFace = home !== null && isActive;
  const mood = useAtomValue(botMoodAtom);
  return (
    <BotSidebarRow
      profile={profile}
      mood={hasBigFace ? mood : (summary?.status ?? 'idle')}
      needsYou={(hasBigFace ? home : summary)?.needsYou}
      hasNews={summary?.unread ?? false}
      isActive={isActive}
      onClick={open}
    />
  );
}
