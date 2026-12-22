import { describe, expect, it } from 'vitest';
import { changeSpeed } from './change-speed';

const RATE = 24_000;
const tone = Float32Array.from({ length: RATE }, (_, i) =>
  Math.sin((2 * Math.PI * 150 * i) / RATE),
);

/** Cycles per second, counted from upward crossings, skipping the fade at each end. */
function frequency(samples: Float32Array): number {
  const middle = samples.subarray(RATE / 10, samples.length - RATE / 10);
  const crossings = middle.filter((value, i) => i > 0 && middle[i - 1] < 0 && value >= 0).length;
  return (crossings * RATE) / middle.length;
}

describe('changeSpeed', () => {
  it.each([0.8, 1.25, 1.5])('at %s changes the length and keeps the pitch', (speed) => {
    const changed = changeSpeed(tone, RATE, speed);
    expect(changed.length / tone.length).toBeCloseTo(1 / speed, 3);
    expect(Math.abs(frequency(changed) - 150)).toBeLessThan(4);
  });

  it('leaves the voice untouched at its own speed', () => {
    expect(changeSpeed(tone, RATE, 1)).toBe(tone);
  });
});
