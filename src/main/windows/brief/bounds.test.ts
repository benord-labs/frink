import { describe, expect, it } from 'vitest';
import { briefBounds } from './bounds';

// A second display above and to the left, so its offsets are negative.
const display = { x: -1600, y: -1000, width: 1600, height: 1000 };

describe('briefBounds', () => {
  it('centres a short panel a third of the way down its own display', () => {
    expect(briefBounds(display, 300)).toEqual({ x: -1140, y: -667, width: 680, height: 300 });
  });

  it('moves up to fit a tall panel and stops growing at 80% of the display', () => {
    expect(briefBounds(display, 700)).toMatchObject({ y: -800, height: 700 });
    expect(briefBounds(display, 5000)).toMatchObject({ y: -900, height: 800 });
  });

  it('keeps Talk near the bottom edge, growing upwards', () => {
    expect(briefBounds(display, 200, 'talk')).toEqual({
      x: -1060,
      y: -224,
      width: 520,
      height: 200,
    });
    expect(briefBounds(display, 300, 'talk')).toMatchObject({ y: -324, height: 300 });
  });

  it('never gets wider than the display', () => {
    expect(briefBounds({ x: 0, y: 0, width: 500, height: 900 }, 300)).toMatchObject({
      x: 0,
      width: 500,
    });
  });
});
