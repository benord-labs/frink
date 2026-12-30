import { expect, it } from 'vitest';
import { pageRows, todayWords, trailWords } from '.';

const NOW = new Date(2026, 5, 10, 12).getTime();
const trail = (at: number, ...pages: Array<[string, number | null]>) => ({
  id: 'job',
  title: 'Answer the sellers',
  app: 'Stockroom',
  at,
  pages: pages.map(([url, ms]) => ({ url, ms })),
});

it('says how many pages and how long, for one job and for today', () => {
  const now = trail(
    NOW,
    ['https://shop.example/inbox', 40_000],
    ['https://shop.example/item/1', 8000],
  );
  const yesterday = trail(NOW - 86_400_000, ['https://shop.example/', 1000]);
  expect(trailWords(now)).toBe('2 pages · 48s');
  expect(trailWords(trail(NOW, ['https://shop.example/', null]))).toBe('1 page');
  expect(todayWords([now, now, yesterday], NOW)).toBe('Today: 4 pages · 1m 36s');
  expect(todayWords([yesterday], NOW)).toBeNull();
});

it('lists each page as people say it, and marks one it had been on before', () => {
  const rows = pageRows(
    trail(
      NOW,
      ['https://www.shop.example/', 300],
      ['https://shop.example/people/7', 9000],
      ['https://www.shop.example/', 2000],
      ['https://shop.example/people/7', null],
    ),
  );
  expect(rows.map(({ place, time }) => [place, time])).toEqual([
    ['shop.example', 'under 1s'],
    ['shop.example/people/7', '9s'],
    ['shop.example', 'again · 2s'],
    ['shop.example/people/7', 'again'],
  ]);
});
