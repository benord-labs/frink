import { expect, it } from 'vitest';
import { pictureCaption } from './picture-caption';

it('uses a picture’s own words, else says who made it', () => {
  expect(pictureCaption({ caption: 'The lamp', madeBy: 'Codex' })).toBe('The lamp');
  expect(pictureCaption({ madeBy: 'Codex' })).toBe('Made by Codex');
  expect(pictureCaption({})).toBeUndefined();
});
