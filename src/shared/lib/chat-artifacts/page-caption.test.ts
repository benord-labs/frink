import { expect, it } from 'vitest';
import { pageCaption } from './page-caption';

it.each([
  ['http://localhost:3000/', 'localhost:3000'],
  ['http://localhost:3000/settings?tab=1#top', 'localhost:3000/settings'],
  ['about:blank', 'about:blank'],
  ['not a page', 'not a page'],
])('%s reads %s', (url, caption) => {
  expect(pageCaption(url)).toBe(caption);
});
