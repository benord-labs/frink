import { describe, expect, it } from 'vitest';
import { createResampler } from './resample';

const tone = (hertz: number, rate: number) =>
  Float32Array.from({ length: rate }, (_, n) => Math.sin((2 * Math.PI * hertz * n) / rate));

/** One second of a tone, in the 128-sample pieces the audio thread hands over. */
function resampled(hertz: number, rate: number): number[] {
  const resample = createResampler(rate, 16_000);
  const input = tone(hertz, rate);
  const output: number[] = [];
  for (let at = 0; at < input.length; at += 128)
    output.push(...resample(input.subarray(at, at + 128)));
  return output;
}

const loudness = (samples: number[]) =>
  Math.sqrt(samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length);

describe('createResampler', () => {
  it.each([48_000, 44_100])('keeps a voice’s length, level and pitch from %i Hz', (rate) => {
    const output = resampled(440, rate);
    expect(output.length).toBeGreaterThan(15_950);
    expect(output.length).toBeLessThanOrEqual(16_000);
    expect(loudness(output)).toBeCloseTo(Math.SQRT1_2, 2);
    const wanted = tone(440, 16_000);
    const middle = output.slice(1_000, 15_000);
    expect(middle.every((sample, n) => Math.abs(sample - wanted[n + 1_000]) < 0.01)).toBe(true);
  });

  it('removes what 16 kHz cannot hold, instead of folding it into the voice', () => {
    expect(loudness(resampled(12_000, 48_000).slice(1_000, 15_000))).toBeLessThan(0.001);
  });

  it('hands samples back untouched when the rate already fits', () => {
    const samples = new Float32Array(3);
    expect(createResampler(16_000, 16_000)(samples)).toBe(samples);
  });
});
