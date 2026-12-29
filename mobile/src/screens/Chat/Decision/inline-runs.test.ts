import { expect, it } from 'vitest';
import { headline, inlineRuns } from './inline-runs';

it('reads bold, italics and code, also inside each other', () => {
  expect(inlineRuns('Use **red `#f00`** or *blue*')).toEqual([
    { text: 'Use ' },
    { text: 'red ', bold: true },
    { text: '#f00', bold: true, code: true },
    { text: ' or ' },
    { text: 'blue', italic: true },
  ]);
});

it.each([
  ['a heading', '# Red'],
  ['a list', '- Red'],
  ['a link', '[Red](https://stockroom.example)'],
  ['an address', '<https://stockroom.example>'],
  ['a tag', 'Red<br>blue'],
])('leaves %s as it was written', (_name, words) => {
  expect(inlineRuns(words)).toEqual([{ text: words }]);
});

it('keeps line breaks and starts each paragraph on a line of its own', () => {
  const text = (words: string) =>
    inlineRuns(words)
      .map((run) => run.text)
      .join('');
  expect(text('Red  \nblue')).toBe('Red\nblue');
  expect(text('Red\n\nblue')).toBe('Red\nblue');
});

it('has the first line of a plan stand for it', () => {
  expect(headline('\n## Label the *shelves*\n\n1. Print')).toBe('Label the *shelves*');
  expect(headline('Count the tape')).toBe('Count the tape');
  expect(headline(' \n')).toBe('');
});
