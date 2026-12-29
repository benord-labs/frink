import { BOT_COLOUR_HEX } from '@frink/shared/lib/bot/character';
import type { BotProfile } from '@frink/shared/types/bot';

const channels = (hex: string) => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));

/** "#rrggbb" with `share` percent of itself and the rest of `other`, as `color-mix` does on desktop. */
export function mix(hex: string, share: number, other: string): string {
  const [a, b] = [channels(hex), channels(other)];
  const mixed = a.map((value, i) => Math.round((value * share + b[i] * (100 - share)) / 100));
  return `#${mixed.map((value) => value.toString(16).padStart(2, '0')).join('')}`;
}

/** The person's bubbles in the bot's chat take its colour, a little lighter by day. */
export function accentFill(colour: BotProfile['colour'], dark: boolean): string {
  const hex = BOT_COLOUR_HEX[colour];
  if (dark) return hex;
  return colour === 'white' ? '#e6e6ea' : mix(hex, 88, '#ffffff');
}
