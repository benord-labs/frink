import { expect, it } from 'vitest';
import { keepLocalPhotos, localPhotos } from './local-photos';

it('gives a message its photos back only when it shows as many', () => {
  keepLocalPhotos('m1', ['file:///lamp.jpg', 'file:///desk.jpg']);
  expect(localPhotos('m1', 2)).toEqual(['file:///lamp.jpg', 'file:///desk.jpg']);
  expect(localPhotos('m1', 1)).toEqual([]);
  expect(localPhotos('m2', 0)).toEqual([]);
});

it('remembers the newest messages only', () => {
  for (let n = 0; n < 31; n++) keepLocalPhotos(`photo-${n}`, [`file:///${n}.jpg`]);
  expect(localPhotos('photo-0', 1)).toEqual([]);
  expect(localPhotos('photo-30', 1)).toEqual(['file:///30.jpg']);
});
