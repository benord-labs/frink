import { describe, expect, it } from 'vitest';
import { BOT_COLOURS } from '../../../shared/types/bot';
import { BOT_COLOUR_HEX, BOT_INK } from './bot-colours';

const channels = (hex: string): number[] =>
  [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255);

function luminance(rgb: number[]): number {
  const [r, g, b] = rgb.map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

describe('the ten colours', () => {
  // Dark mode shows the colour itself. Light mode mixes in white, which only helps dark text.
  it.each(BOT_COLOURS)('%s keeps bubble text readable', (colour) => {
    const ground = luminance(channels(BOT_COLOUR_HEX[colour]));
    const ink = luminance(channels(BOT_INK));
    expect((ground + 0.05) / (ink + 0.05)).toBeGreaterThanOrEqual(4.5);
  });
});
