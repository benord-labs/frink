import type { BotProfile } from '../../../types/bot';

export { BODY_DRAWINGS } from './bodies';
export { FRINK_PIXELS, FRINK_PIXELS_WIDE } from './frink';
export { HAT_DRAWINGS } from './hats';

export const BOT_COLOUR_HEX: Record<BotProfile['colour'], string> = {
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

/** Text on any of the ten colours. */
export const BOT_INK = '#17131f';

const PALE_HATS = new Set<BotProfile['hat']>(['beanie', 'chef', 'halo']);

/** Whether a look needs an edge on a light page. */
export const isPaleLook = ({ colour, hat }: Pick<BotProfile, 'colour' | 'hat'>): boolean =>
  colour === 'white' || PALE_HATS.has(hat);
