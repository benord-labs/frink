import { useAtomValue } from 'jotai';
import type { ReactNode } from 'react';
import { botChatAtom } from '@/lib/bot/bot-chat';
import { useIsBotChat } from '@/lib/bot/use-is-bot-chat';
import { BOT_PROFILE } from '../../../../../../../shared/types/bot';

type Props = { chatId: string | null; children: ReactNode };

/** The composer, or one line instead of it where the bot did a job, as only the bot writes there. */
export function BotChatGate({ chatId, children }: Props): ReactNode {
  const isJob = useIsBotChat(chatId);
  const { name } = useAtomValue(botChatAtom)?.profile ?? BOT_PROFILE;
  if (!isJob) return children;
  return (
    <p className="px-4 pb-4 text-center text-sm text-muted-foreground">
      {name} worked here. Talk to {name} in its own chat.
    </p>
  );
}
