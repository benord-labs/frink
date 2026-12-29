import type { CSSProperties } from 'react';
import { BOT_COLOUR_HEX, BOT_INK } from '../../../shared/lib/bot/character';
import type { BotProfile } from '../../../shared/types/bot';

type BotColour = BotProfile['colour'];

/** The amber dot: it needs the person. */
export const BOT_NEEDS_DOT_CLASS =
  'bg-[hsl(var(--status-warning-solid))] dark:bg-[hsl(var(--status-warning-foreground))]';

type BotAccentStyle = CSSProperties & Record<`--bot${string}`, string>;

/** Puts the character's colour in reach of everything inside, for `BOT_ACCENT_CLASS`. */
export function botAccentStyle(colour: BotColour): BotAccentStyle {
  const hex = BOT_COLOUR_HEX[colour];
  return {
    '--bot': hex,
    '--bot-day': colour === 'white' ? '#e6e6ea' : `color-mix(in srgb, ${hex} 88%, white)`,
    '--bot-ink': BOT_INK,
  };
}

/** The person's bubbles and the send button: the only things that take the character's colour. */
export const BOT_ACCENT_CLASS = 'bg-(--bot-day) text-(--bot-ink) dark:bg-(--bot)';

/** Quieter words on `BOT_ACCENT_CLASS`: the theme's grey does not show on the character's colour. */
export const BOT_ACCENT_MUTED_CLASS = 'text-(--bot-ink)/85';

/** Something said in the bot's chat, by either side. */
export const BOT_BUBBLE_CLASS =
  'w-fit max-w-[min(82%,520px)] rounded-[19px] px-[15px] py-2 text-[14.5px] leading-[22px] whitespace-pre-wrap wrap-anywhere';
