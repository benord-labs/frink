import { expect, it } from 'vitest';
import { accentFill, mix } from './colour';

it('mixes two colours by their shares', () => {
  expect(mix('#000000', 100, '#ffffff')).toBe('#000000');
  expect(mix('#000000', 50, '#ffffff')).toBe('#808080');
  expect(mix('#b9a1f7', 62, '#ffffff')).toBe('#d4c5fa');
});

it('keeps a white character’s bubbles visible on a white page', () => {
  expect(accentFill('white', false)).toBe('#e6e6ea');
  expect(accentFill('violet', true)).toBe('#b9a1f7');
});
