import { expect, it } from 'vitest';
import type { Share } from '@frink/shared/types/remote/mobile-share';
import { placeShares } from './place';

const LAMP = 'https://market.example/item/42';
const share = (id: string, text: string, photos = 0): Share => ({
  id,
  text,
  photos: Array.from({ length: photos }, (_, n) => ({ uri: `file:///${id}-${n}`, name: 'a.jpg' })),
});

it('starts the message, leaving a fresh line for words', () => {
  expect(placeShares('', 10, [share('a', LAMP)])).toEqual({
    text: `${LAMP}\n`,
    photos: [],
    placed: ['a'],
  });
});

it('adds to a half-typed message and never replaces it', () => {
  const { text } = placeShares('is this one ok', 10, [share('a', LAMP), share('b', 'or this')]);
  expect(text).toBe(`is this one ok\n${LAMP}\nor this\n`);
});

it('does not repeat what is on a line of its own already', () => {
  const draft = `${LAMP}\nwhat about this`;
  expect(placeShares(draft, 10, [share('a', LAMP)])).toMatchObject({ text: draft, placed: ['a'] });
  // Part of a line is not the same thing.
  expect(placeShares('a lamp?', 10, [share('a', 'lamp')]).text).toBe('a lamp?\nlamp\n');
});

it('leaves the words alone for a photo', () => {
  const next = placeShares('how much for ', 10, [share('a', '', 1)]);
  expect(next.text).toBe('how much for ');
  expect(next.photos).toHaveLength(1);
});

it('keeps back what no longer fits, whole', () => {
  const waiting = [share('a', 'one', 2), share('b', 'two', 2), share('c', 'three')];
  expect(placeShares('', 3, waiting)).toMatchObject({ text: 'one\n', placed: ['a'] });
  expect(placeShares('x'.repeat(31_990), 3, [share('a', LAMP)]).placed).toEqual([]);
});
