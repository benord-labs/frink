import { expect, it } from 'vitest';
import { createVoiceLine, DOT, isStill } from './voice-line';

const COUNT = 41;
const MIDDLE = 20;
/** Lets the line run for a while and gives its last shape. */
function run(
  line: ReturnType<typeof createVoiceLine>,
  frames: number,
  mode: Parameters<typeof line.next>[2],
  level = 0,
) {
  let lengths: number[] = [];
  for (let frame = 0; frame < frames; frame += 1) lengths = line.next(33, COUNT, mode, level);
  return lengths;
}

it('lets sound enter in the middle and move outward, the same on both sides', () => {
  const line = createVoiceLine();
  const early = run(line, 3, 'you', 1);
  expect(early[MIDDLE]).toBeGreaterThan(DOT * 4);
  expect(early[2]).toBeLessThan(DOT * 1.5);
  const later = run(line, 30, 'you', 1);
  expect(later[8]).toBeGreaterThan(early[8]);
  for (let away = 0; away <= MIDDLE; away += 1)
    expect(later[MIDDLE - away]).toBeCloseTo(later[MIDDLE + away]);
});

it('comes to rest as a row of dots', () => {
  const line = createVoiceLine();
  run(line, 20, 'frink', 1);
  expect(isStill(run(line, 1, 'still'))).toBe(false);
  const rest = run(line, 6, 'still');
  expect(rest).toEqual(Array(COUNT).fill(DOT));
});

it('sends one slow swell from left to right while thinking', () => {
  const line = createVoiceLine();
  const crest = (lengths: number[]) => lengths.indexOf(Math.max(...lengths));
  const first = crest(run(line, 18, 'thinking'));
  const second = crest(run(line, 18, 'thinking'));
  expect(second).toBeGreaterThan(first);
});

it('keeps one shape that only grows and shrinks for people who asked for less motion', () => {
  const line = createVoiceLine();
  const [quiet, loud] = [line.calm(COUNT, 0.3), line.calm(COUNT, 0.6)];
  const grown = loud.map((length, at) => (length - DOT) / (quiet[at] - DOT));
  for (const share of grown) expect(share).toBeCloseTo(2);
  expect(isStill(line.calm(COUNT, 0))).toBe(true);
});
