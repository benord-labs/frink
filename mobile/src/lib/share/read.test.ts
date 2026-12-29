import { expect, it } from 'vitest';
import { readShare, SHARED_TEXT_MAX } from './read';

const LAMP = 'https://market.example/item/42';
const url = (value: string) => ({ shareType: 'url', value });
const text = (value: string) => ({ shareType: 'text', value });
const image = (value: string) => ({ shareType: 'image', value });

it('reads a link, words and a photo', () => {
  expect(readShare([url(LAMP)])).toEqual({ text: LAMP, photos: [] });
  expect(
    readShare([text(' Brass lamp, £12 '), url(LAMP), image('file:///group/lamp.heic')]),
  ).toEqual({ text: `Brass lamp, £12\n${LAMP}`, photos: ['file:///group/lamp.heic'] });
});

it('says a link once when the app put it in its words too', () => {
  const words = `Look at this lamp: ${LAMP}`;
  expect(readShare([text(words), url(LAMP), url(LAMP)]).text).toBe(words);
});

it.each([
  'javascript:alert(1)',
  'file:///etc/passwd',
  'frink-mobile://pair?code=a',
  'tel:123',
  'https://market.example/a b',
  `https://market.example/${'a'.repeat(4_000)}`,
])('takes no link but a web address of a fair length: %.40s', (link) => {
  expect(readShare([url(link)])).toEqual({ text: '', photos: [] });
});

it('takes a photo only as a file, never as an address to load', () => {
  expect(readShare([image('https://market.example/lamp.jpg')]).photos).toEqual([]);
  const many = Array.from({ length: 14 }, (_, index) => image(`file:///group/${index}.jpg`));
  expect(readShare(many).photos).toHaveLength(10);
});

it('ignores what it does not know', () => {
  expect(readShare([{ shareType: 'video', value: 'file:///group/clip.mov' }])).toEqual({
    text: '',
    photos: [],
  });
});

it('cuts very long words, between whole characters, and shows it', () => {
  expect(readShare([text('a'.repeat(SHARED_TEXT_MAX))]).text).toHaveLength(SHARED_TEXT_MAX);
  const { text: cut } = readShare([text('🛋️'.repeat(SHARED_TEXT_MAX))]);
  expect(cut.length).toBeLessThanOrEqual(SHARED_TEXT_MAX);
  expect(cut.endsWith('…')).toBe(true);
  expect(cut.isWellFormed()).toBe(true);
});
