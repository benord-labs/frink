import { describe, expect, it } from 'vitest';
import { BOT_BODIES, BOT_COLOURS, BOT_HATS } from '../../../types/bot';
import { BODY_DRAWINGS, BOT_COLOUR_HEX, BOT_INK, HAT_DRAWINGS } from '.';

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

it('draws every body and hat with numbers a path can hold', () => {
  const paths = [
    ...BOT_BODIES.flatMap((body) => BODY_DRAWINGS[body].paths ?? []),
    ...BOT_HATS.flatMap((hat) => HAT_DRAWINGS[hat].map(({ d }) => d)),
  ];
  expect(paths.filter((path) => /NaN|undefined|e-/.test(path))).toEqual([]);
});
