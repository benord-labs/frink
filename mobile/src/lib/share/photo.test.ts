import { expect, it } from 'vitest';
import { photoName } from './photo';

it.each([
  ['file:///group/a1/IMG_0042.HEIC', 'IMG_0042.jpg'],
  ['file:///group/a1/brass%20lamp.png', 'brass lamp.jpg'],
  ['file:///group/a1/..%2F..%2Fsecrets.png', '.._.._secrets.jpg'],
  ['file:///group/a1/50%.png', '50%.jpg'],
  ['file:///group/a1/.png', 'photo.jpg'],
  ['data:image/png;base64,AAAA', 'photo.jpg'],
])('names a photo after its file: %s', (uri, name) => {
  expect(photoName(uri)).toBe(name);
});
