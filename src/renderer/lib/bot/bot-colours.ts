import type { CSSProperties } from 'react';
import type { BotProfile } from '../../../shared/types/bot';

export type BotColour = BotProfile['colour'];

export const BOT_COLOUR_HEX: Record<BotColour, string> = {
  violet: '#b9a1f7',
  coral: '#f26b5b',
  orange: '#f59a4f',
  sun: '#f5d36b',
  mint: '#6fd3a2',
  teal: '#5ccfc4',
  sky: '#7cb7f5',
  pink: '#f59ac4',
  clay: '#d29257',
  white: '#f2f2f2',
};

/** The amber dot: it needs the person. */
export const BOT_NEEDS_DOT_CLASS =
  'bg-[hsl(var(--status-warning-solid))] dark:bg-[hsl(var(--status-warning-foreground))]';

/** Text on any of the ten colours. */
export const BOT_INK = '#17131f';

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

/** Something said in the bot's chat, by either side. */
export const BOT_BUBBLE_CLASS =
  'w-fit max-w-[min(82%,520px)] rounded-[19px] px-[15px] py-2 text-[14.5px] leading-[22px] whitespace-pre-wrap wrap-anywhere';
