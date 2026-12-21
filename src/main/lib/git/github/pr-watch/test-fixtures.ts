import type { CheckItem } from '../types';
import type { PrRead, PrReview } from './read';

export const check = (name: string, status: CheckItem['status'], url?: string): CheckItem => ({
  name,
  status,
  url,
});

export const prReview = (overrides: Partial<PrReview> = {}): PrReview => ({
  id: 'r1',
  author: 'reviewer',
  trusted: true,
  bot: false,
  state: 'COMMENTED',
  body: 'Please rename this.',
  at: '2026-12-16T12:05:00Z',
  ...overrides,
});

/** An open, green, mergeable PR opened by `me`; override what a test is about. */
export const prRead = (overrides: Partial<PrRead> = {}): PrRead => ({
  number: 7,
  title: 'Add the thing',
  url: 'https://github.com/o/r/pull/7',
  repo: 'o/r',
  state: 'OPEN',
  isDraft: false,
  headSha: 'aaa1111',
  headRef: 'feature',
  baseRef: 'main',
  mergeable: 'MERGEABLE',
  checks: [check('lint', 'success'), check('test', 'success')],
  reviews: [],
  author: 'me',
  createdAt: '2026-12-16T11:59:00Z',
  mergedAt: null,
  ...overrides,
});
