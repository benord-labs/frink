import { expect, it } from 'vitest';
import { type BotMood, moveOf } from './motion';

const MOODS: BotMood[] = ['idle', 'working', 'needs_you', 'asleep', 'done'];

it.each(MOODS)('%s has a pose for every moment, and ends where it began', (mood) => {
  const { inputRange, turn, y, wide, tall } = moveOf(mood);
  for (const poses of [turn, y, wide, tall]) {
    expect(poses).toHaveLength(inputRange.length);
    expect(poses.at(-1)).toBe(poses[0]);
  }
  expect(inputRange).toEqual([...inputRange].sort((a, b) => a - b));
  expect([inputRange[0], inputRange.at(-1)]).toEqual([0, 1]);
});

it('moves on and on only while there is something to see', () => {
  expect(MOODS.map((mood) => moveOf(mood).times)).toEqual([0, -1, -1, 3, 2]);
});
