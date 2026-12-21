import { afterEach, describe, expect, it, vi } from 'vitest';
import * as shellEnv from '../../shell-env';
import { classifyGhError, markBotReviews, readBaseChecks, readPullRequest } from './read';
import { prRead, prReview } from './test-fixtures';

const execGh = vi.spyOn(shellEnv, 'execWithShellEnv');
const answer = <T>(value: T) => ({ stdout: JSON.stringify(value), stderr: '' });
/** What `gh api --paginate --jq` prints: one JSON object per line, across every page. */
const lines = <T>(values: T[]) => ({
  stdout: values.map((v) => JSON.stringify(v)).join('\n'),
  stderr: '',
});

afterEach(() => execGh.mockReset());

const ghPr = {
  number: 7,
  title: 'Add the thing',
  url: 'https://github.com/o/r/pull/7',
  state: 'OPEN',
  isDraft: false,
  headRefOid: 'abc',
  headRefName: 'feature',
  baseRefName: 'main',
  mergeable: 'CONFLICTING',
  author: { login: 'me' },
  createdAt: '2026-12-16T11:59:00Z',
  mergedAt: null,
  reviews: [
    {
      id: 'PRR_1',
      author: { login: 'coderabbitai' },
      authorAssociation: 'NONE',
      state: 'COMMENTED',
      body: 'Actionable comments posted: 1',
      submittedAt: '2026-12-16T12:05:00Z',
    },
    {
      id: 'PRR_2',
      author: { login: 'teammate' },
      authorAssociation: 'COLLABORATOR',
      state: 'CHANGES_REQUESTED',
      body: 'Rename it',
      submittedAt: '2026-12-16T12:06:00Z',
    },
  ],
  statusCheckRollup: [
    { name: 'workflow', status: 'COMPLETED', conclusion: 'STARTUP_FAILURE' },
    { context: 'deploy', state: 'EXPECTED' },
    { name: 'lint', status: 'COMPLETED', conclusion: 'SUCCESS', detailsUrl: 'https://x/1' },
  ],
};

describe('readPullRequest', () => {
  it('reads a PR by URL, keeps unknown check states, and marks who may be quoted', async () => {
    execGh.mockResolvedValueOnce(answer(ghPr));

    const read = await readPullRequest('https://github.com/o/r/pull/7');

    expect(execGh).toHaveBeenCalledWith(
      'gh',
      expect.arrayContaining(['pr', 'view', 'https://github.com/o/r/pull/7', '--json']),
      expect.any(Object),
    );
    expect(read).toMatchObject({ repo: 'o/r', headSha: 'abc', mergeable: 'CONFLICTING' });
    expect(read.checks.map((check) => check.status)).toEqual(['failure', 'pending', 'success']);
    expect(read.reviews.map((review) => [review.author, review.trusted])).toEqual([
      ['coderabbitai', false],
      ['teammate', true],
    ]);
  });
});

describe('markBotReviews', () => {
  it('trusts reviews by an installed bot, reading every page of reviews', async () => {
    execGh.mockResolvedValueOnce(lines([{ login: 'coderabbitai[bot]' }]));
    const read = prRead({ reviews: [prReview({ author: 'coderabbitai', trusted: false })] });

    const marked = await markBotReviews(read);

    expect(marked.reviews[0]).toMatchObject({ trusted: true, bot: true });
    expect(execGh.mock.calls[0][1]).toEqual(
      expect.arrayContaining(['--paginate', 'repos/o/r/pulls/7/reviews?per_page=100']),
    );
  });
});

describe('readBaseChecks', () => {
  it('collects failing and still-running checks across check runs and commit statuses', async () => {
    execGh
      .mockResolvedValueOnce(
        lines([
          { name: 'canary', done: true, failed: true },
          { name: 'suite', done: false, failed: false },
        ]),
      )
      .mockResolvedValueOnce(lines([{ name: 'ci/legacy', done: true, failed: true }]));

    expect(await readBaseChecks('o/r', 'main')).toEqual({
      failing: ['canary', 'ci/legacy'],
      pending: ['suite'],
    });
    for (const [, args] of execGh.mock.calls) expect(args).toContain('--paginate');
  });
});

describe('classifyGhError', () => {
  it.each([
    [Object.assign(new Error('spawn gh ENOENT'), { code: 'ENOENT' }), 'missing'],
    [
      Object.assign(new Error('exit 4'), { stderr: 'To get started, run: gh auth login' }),
      'signed-out',
    ],
    [
      Object.assign(new Error('exit 1'), { stderr: 'HTTP 403: API rate limit exceeded' }),
      'rate-limited',
    ],
    [
      Object.assign(new Error('exit 1'), { stderr: 'GraphQL: Could not resolve to a PullRequest' }),
      'not-found',
    ],
    [new Error('connect ETIMEDOUT'), 'offline'],
  ])('names the cause of %s', (error, kind) => {
    expect(classifyGhError(error).kind).toBe(kind);
  });
});
