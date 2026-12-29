import { expect, it } from 'vitest';
import { frameOf } from './picture-frame';

it.each([
  ['a square', 1, { width: 240, height: 240 }],
  ['a wide page', 1.6, { width: 240, height: 150 }],
  ['a tall photo', 9 / 16, { width: 180, height: 320 }],
  ['a very long page', 0.1, { width: 128, height: 320 }],
  ['a very wide strip', 10, { width: 240, height: 96 }],
])('gives %s its own shape within the limits', (_name, ratio, frame) => {
  expect(frameOf(ratio)).toEqual(frame);
});
