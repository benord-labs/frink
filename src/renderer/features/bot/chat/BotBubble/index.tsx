import type { ReactElement, ReactNode } from 'react';
import type { BotProfile } from '../../../../../shared/types/bot';
import { BOT_ACCENT_CLASS, BOT_BUBBLE_CLASS, botAccentStyle } from '@/lib/bot/bot-colours';
import { cn } from '@/lib/utils';

type Props = {
  children: ReactNode;
  /** The character's colour, for what the person said; without it, the bot speaks. */
  mine?: BotProfile['colour'];
  /** Somebody else's words, such as an app's: an outline, so they don't look like the bot's own. */
  isQuote?: boolean;
};

/** Something said in the bot's chat. Sits in a flex column. */
export function BotBubble({ children, mine, isQuote = false }: Props): ReactElement {
  return (
    <div
      style={mine && botAccentStyle(mine)}
      className={cn(
        BOT_BUBBLE_CLASS,
        mine
          ? cn('my-2.5 self-end', BOT_ACCENT_CLASS)
          : cn('self-start text-foreground', isQuote ? 'ring-1 ring-border' : 'bg-accent'),
      )}
    >
      {children}
    </div>
  );
}
