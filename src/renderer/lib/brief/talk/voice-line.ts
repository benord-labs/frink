/** What the line shows. `still`: nobody is making a sound that counts. */
export type VoiceLineMode = 'you' | 'frink' | 'thinking' | 'still';

export const BAR_PITCH = 6;
/** A bar at rest is a dot as tall as it is wide. */
export const DOT = 2;
const TALLEST = 32;
const SWELL = 4;
/** How long sound takes to move one bar outward. */
const STEP_MS = 40;
const SWELL_MS = 2_400;
const SETTLE_MS = 120;
/** Without a ripple the bars stay put and change this often. */
export const CALM_MS = 250;
/** Sound this quiet, or movement this small, does not show. */
const SILENCE = 0.02;

/** Longest in the middle, a dot at both ends. */
const taper = (share: number) => (1 - share * share) ** 1.5;
const lerp = (from: number, to: number, share: number) => from + (to - from) * share;

/** Bar lengths over time: loudness enters in the middle and moves outward to both sides. */
export function createVoiceLine() {
  /** Loudness by age, the newest first; `trail[n]` is `n` bars from the middle. */
  let trail: number[] = [];
  let loudness = 0;
  /** Falls to 0 while the line comes to rest. */
  let strength = 1;
  let sinceStep = 0;
  let swellAt = 0;

  function advance(ms: number, level: number, reach: number): void {
    // Up quickly and down slowly, as a voice is heard.
    const ease = level > loudness ? 0.6 : 0.25;
    loudness = lerp(loudness, level, 1 - (1 - ease) ** (ms / STEP_MS));
    sinceStep += ms;
    for (; sinceStep >= STEP_MS; sinceStep -= STEP_MS) trail = [loudness, ...trail].slice(0, reach);
  }

  return {
    /** Lengths in pixels, left to right, `ms` after the last ones. */
    next(ms: number, count: number, mode: VoiceLineMode, level: number): number[] {
      const middle = (count - 1) / 2;
      const reach = Math.ceil(middle) + 2;
      if (mode === 'you' || mode === 'frink') strength = 1;
      else strength = Math.max(0, strength - ms / SETTLE_MS);
      advance(ms, mode === 'you' || mode === 'frink' ? level : 0, reach);
      if (strength === 0) trail = [];
      swellAt = mode === 'thinking' ? (swellAt + ms) % SWELL_MS : 0;
      const between = sinceStep / STEP_MS;
      const crest = lerp(-0.2, 1.2, swellAt / SWELL_MS) * count;
      return Array.from({ length: count }, (_, at) => {
        const away = Math.abs(at - middle);
        const near = Math.floor(away);
        const older = trail[near] ?? 0;
        const newer = near === 0 ? loudness : (trail[near - 1] ?? 0);
        const heard = lerp(older, newer, between) * strength;
        const swell =
          mode === 'thinking' ? SWELL * Math.exp(-(((at - crest) / (count * 0.09)) ** 2)) : 0;
        return DOT + (TALLEST - DOT) * heard * taper(away / (middle + 1)) + swell;
      });
    },
    /** One fixed shape as tall as the sound, for people who asked for less motion. */
    calm(count: number, level: number): number[] {
      const middle = (count - 1) / 2;
      return Array.from({ length: count }, (_, at) => {
        const share = Math.abs(at - middle) / (middle + 1);
        const texture = 0.6 + 0.4 * Math.abs(Math.sin(at * 1.7));
        return DOT + (TALLEST - DOT) * level * taper(share) * texture;
      });
    },
  };
}

export const isStill = (lengths: number[]): boolean =>
  lengths.every((length) => length - DOT < TALLEST * SILENCE);
