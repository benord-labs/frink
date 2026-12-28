import { useAtomValue } from 'jotai';
import type { ReactNode } from 'react';
import { BotPoke } from '@/features/bot';
import { chatPanelsAtomFamily } from '@/lib/atoms/side-panel-dock';
import { botHomeAtom, botMoodAtom, botPageAtom } from '@/lib/bot/bot-chat';
import { useWakeBot } from '@/lib/bot/use-bot-work';
import type { BotProfile } from '../../../../../shared/types/bot';
import { userMessageIdsForSubChatAtomFamily } from '../../stores/message-store';

type Props = {
  chatId: string;
  /** Null in any chat but the bot's. */
  profile: BotProfile | null;
};

/** The character on the message box while neither the pane nor the hello shows it. Its own height keeps
 * messages from ending up behind it. */
export function BotPerch({ chatId, profile }: Props): ReactNode {
  const home = useAtomValue(botHomeAtom);
  const mood = useAtomValue(botMoodAtom);
  const isPaneOpen = useAtomValue(chatPanelsAtomFamily(chatId)).open;
  const hasPage = useAtomValue(botPageAtom) !== null;
  const hasMessages =
    useAtomValue(userMessageIdsForSubChatAtomFamily(home?.subChatId ?? '')).length > 0;
  const wake = useWakeBot();
  if (!profile || !home) return null;
  if ((isPaneOpen && !hasPage) || !(hasMessages || home.items.length > 0)) return null;
  return (
    <div className="relative z-20 px-2">
      <div className="pointer-events-none! relative mx-auto h-14 max-w-2xl">
        <BotPoke
          profile={profile}
          mood={mood}
          size={54}
          onPoke={wake}
          className="pointer-events-auto absolute -bottom-2 left-6 [&_svg]:pointer-events-none motion-safe:animate-in motion-safe:slide-in-from-bottom-6 motion-safe:zoom-in-75 motion-safe:duration-300"
        />
      </div>
    </div>
  );
}
