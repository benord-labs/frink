import type { ReactElement, ReactNode } from 'react';
import type { BotProfile } from '../../../../../shared/types/bot';
import { BOT_ACCENT_CLASS, BOT_BUBBLE_CLASS, botAccentStyle } from '@/lib/bot/bot-colours';
import { cn } from '@/lib/utils';

type Props = {
  children: ReactNode;
  /** The character's colour, for what the person said; without it, the bot speaks. */
  mine?: BotProfile['colour'];
};

/** Something said in the bot's chat. Sits in a flex column. */
export function BotBubble({ children, mine }: Props): ReactElement {
  return (
    <div
      style={mine && botAccentStyle(mine)}
      className={cn(
        BOT_BUBBLE_CLASS,
        mine ? cn('my-2.5 self-end', BOT_ACCENT_CLASS) : 'self-start bg-accent text-foreground',
      )}
    >
      {children}
    </div>
  );
}
