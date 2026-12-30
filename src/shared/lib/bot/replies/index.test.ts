import { expect, it } from 'vitest';
import { repliesAt, secondsIn, timeIn } from '.';

it('reads a time the way people type it', () => {
  expect(['9', '930', '9:30', '09.30', ' 2359 ', '0'].map(timeIn)).toEqual([
    '09:00',
    '09:30',
    '09:30',
    '09:30',
    '23:59',
    '00:00',
  ]);
  expect(['', '24', '9:7', '12:60', 'nine', '12345'].map(timeIn)).toEqual(Array(6).fill(null));
});

it('reads seconds, up to an hour', () => {
  expect(['45', '45 s', '-3', '9999', '', 'soon'].map(secondsIn)).toEqual([
    45,
    45,
    0,
    3600,
    null,
    null,
  ]);
});

it('says when an answer goes', () => {
  expect(repliesAt(new Date(2026, 5, 10, 9, 2).getTime())).toMatch(/^Replies at 0?9:02(am)?$/);
});
