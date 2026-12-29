import { expect, it } from 'vitest';
import { frameOf } from './picture-frame';

it.each([
  ['a square', 1, { width: 240, height: 240 }],
  ['a wide page', 1.6, { width: 240, height: 150 }],
  ['a tall photo', 9 / 16, { width: 180, height: 320 }],
  ['a very long page', 0.1, { width: 128, height: 320 }],
  ['a very wide strip', 10, { width: 240, height: 96 }],
])('gives %s its own shape within the limits', (_name, ratio, frame) => {
  expect(frameOf(ratio, 'alone').frame).toEqual(frame);
});

it('fills a card, and cuts it no taller than it may be', () => {
  expect(frameOf(0.1, 'card')).toEqual({
    frame: { width: '100%', maxHeight: 260 },
    inner: { width: '100%', aspectRatio: 0.4 },
  });
});
