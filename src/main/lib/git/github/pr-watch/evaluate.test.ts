import { describe, expect, it } from 'vitest';
import { evaluateWatch, FIX_ROUND_LIMIT, initialWatchState, type WatchState } from './evaluate';
import type { BaseChecks, PrRead } from './read';
import { check, prRead, prReview as review } from './test-fixtures';

const NOW = Date.parse('2026-12-16T12:00:00Z');
const MIN = 60_000;
const NO_BASE: BaseChecks = { failing: [], pending: [] };

const pr = (overrides: Partial<PrRead> = {}) => prRead({ headSha: 'aaa', ...overrides });
const watching = (overrides: Partial<WatchState> = {}): WatchState => ({
  ...initialWatchState(NOW, false),
  headSha: 'aaa',
  ...overrides,
});
const run = (state: WatchState, read: PrRead, base = NO_BASE, now = NOW) =>
  evaluateWatch(state, read, base, 'me', now);
const kinds = (result: ReturnType<typeof run>) => result.news.map((item) => item.kind);

describe('evaluateWatch checks', () => {
  it('stays quiet while checks run, then wakes once listing every failure', () => {
    const running = run(
      watching(),
      pr({ checks: [check('lint', 'failure'), check('test', 'pending')] }),
    );
    expect(running.news).toEqual([]);
    expect(running.snapshot.phase).toBe('failing');

    const settled = run(
      running.next,
      pr({ checks: [check('lint', 'failure'), check('test', 'failure')] }),
    );
    expect(settled.news).toEqual([
      { kind: 'checks-failed', failed: [check('lint', 'failure'), check('test', 'failure')] },
    ]);
    expect(
      run(settled.next, pr({ checks: [check('lint', 'failure'), check('test', 'failure')] })).news,
    ).toEqual([]);
  });

  it('reports a failure while another check hangs once it has waited 45 minutes', () => {
    const checks = [check('lint', 'failure'), check('e2e', 'pending')];
    const first = run(watching(), pr({ checks }));
    expect(run(first.next, pr({ checks }), NO_BASE, NOW + 44 * MIN).news).toEqual([]);
    expect(kinds(run(first.next, pr({ checks }), NO_BASE, NOW + 46 * MIN))).toEqual([
      'checks-failed',
    ]);
  });

  it('never counts a check that also fails on the base tip, and waits while the base still runs it', () => {
    const checks = [check('canary', 'failure'), check('lint', 'success')];
    const ignored = run(watching(), pr({ checks }), { failing: ['canary'], pending: [] });
    expect(ignored.news).toEqual([]);
    expect(ignored.ignored).toEqual(['canary']);
    expect(ignored.snapshot.phase).toBe('ready');

    const deferred = run(watching(), pr({ checks }), { failing: [], pending: ['canary'] });
    expect(deferred.news).toEqual([]);
    expect(deferred.snapshot.phase).toBe('pending');
  });

  it('treats a moved head with an empty rollup as running, not as the old failures', () => {
    const told = watching({ toldFailed: ['lint'], failingSince: NOW - 10 * MIN });
    const moved = run(told, pr({ headSha: 'bbb', checks: [] }));
    expect(moved.news).toEqual([]);
    expect(moved.next).toMatchObject({ headSha: 'bbb', toldFailed: [], failingSince: null });
  });

  it('keeps what it told on an unchanged head when a read loses the rollup', () => {
    const told = watching({ toldFailed: ['lint'] });
    expect(run(told, pr({ checks: [] })).next.toldFailed).toEqual(['lint']);
  });

  it('reports the same failure again once a push leaves it red', () => {
    const told = watching({ toldFailed: ['lint'] });
    const checks = [check('lint', 'failure')];
    expect(run(told, pr({ checks })).news).toEqual([]);
    expect(kinds(run(told, pr({ headSha: 'bbb', checks })))).toEqual(['checks-failed']);
  });
});

describe('evaluateWatch conflicts', () => {
  it('reports a conflict once per head', () => {
    const first = run(watching(), pr({ mergeable: 'CONFLICTING' }));
    expect(kinds(first)).toEqual(['conflicting']);
    expect(run(first.next, pr({ mergeable: 'CONFLICTING' })).news).toEqual([]);
    expect(kinds(run(first.next, pr({ headSha: 'bbb', mergeable: 'CONFLICTING' })))).toEqual([
      'conflicting',
    ]);
  });

  it('reads UNKNOWN as unchanged on the same head and as not yet conflicting on a new one', () => {
    const told = watching({ toldConflict: true });
    expect(run(told, pr({ mergeable: 'UNKNOWN' })).next.toldConflict).toBe(true);
    const pushed = run(told, pr({ headSha: 'bbb', mergeable: 'UNKNOWN' }));
    expect(pushed.news).toEqual([]);
    expect(pushed.next.toldConflict).toBe(false);
  });
});

describe('evaluateWatch reviews', () => {
  it('wakes for a trusted review once checks settle, carrying it with the failures', () => {
    const reviews = [review()];
    const running = run(watching(), pr({ reviews, checks: [check('lint', 'pending')] }));
    expect(running.news).toEqual([]);
    expect(running.next.reviewsThrough).toBe(watching().reviewsThrough);

    const settled = run(running.next, pr({ reviews, checks: [check('lint', 'failure')] }));
    expect(kinds(settled)).toEqual(['checks-failed', 'reviews']);
    expect(run(settled.next, pr({ reviews, checks: [check('lint', 'failure')] })).news).toEqual([]);
  });

  it('skips reviews that are approvals, empty, untrusted, or the viewer’s own, and moves past them', () => {
    const reviews = [
      review({ id: 'a', state: 'APPROVED' }),
      review({ id: 'b', body: '  ' }),
      review({ id: 'c', trusted: false }),
      review({ id: 'd', author: 'me' }),
    ];
    const result = run(watching(), pr({ reviews }));
    expect(result.news).toEqual([]);
    expect(result.next.reviewsThrough).toBe('2026-12-16T12:05:00Z');
  });

  it('goes quiet on reviews after three review-only wakes until the next push', () => {
    const reviews = [review()];
    expect(run(watching({ commentWakes: 2 }), pr({ reviews })).next.commentWakes).toBe(3);
    expect(run(watching({ commentWakes: 3 }), pr({ reviews })).news).toEqual([]);
    expect(kinds(run(watching({ commentWakes: 3 }), pr({ headSha: 'bbb', reviews })))).toEqual([
      'reviews',
    ]);
  });
});

describe('evaluateWatch lifecycle', () => {
  it('treats news already settled at auto-watch’s first read as told', () => {
    const baseline = { ...initialWatchState(NOW, true) };
    const settled = run(
      baseline,
      pr({ checks: [check('lint', 'failure')], mergeable: 'CONFLICTING' }),
    );
    expect(settled.news).toEqual([]);
    expect(
      run(settled.next, pr({ checks: [check('lint', 'failure')], mergeable: 'CONFLICTING' })).news,
    ).toEqual([]);

    const running = run(baseline, pr({ checks: [check('lint', 'pending')] }));
    expect(kinds(run(running.next, pr({ checks: [check('lint', 'failure')] })))).toEqual([
      'checks-failed',
    ]);
  });

  it('counts fix rounds across pushes, pauses at the limit, and resets on an all-green run', () => {
    const red = (sha: string) => pr({ headSha: sha, checks: [check('lint', 'failure')] });
    let state = watching();
    for (let round = 1; round <= FIX_ROUND_LIMIT; round++) {
      const result = run(state, red(`sha${round}`));
      expect(kinds(result)).toEqual(['checks-failed']);
      state = result.next;
    }
    const paused = run(state, red('sha-last'));
    expect(paused.news).toEqual([]);
    expect(paused.pause).toMatch(/3 fix rounds/);

    expect(run(state, pr({ headSha: 'green' })).next.fixRounds).toBe(0);
  });

  it('ends on merge, close, or three days without a push, and never wakes a draft', () => {
    expect(run(watching(), pr({ state: 'MERGED' })).end).toBe('merged');
    expect(run(watching(), pr({ state: 'CLOSED' })).end).toBe('closed');
    expect(run(watching({ headSeenAt: NOW - 4 * 24 * 60 * MIN }), pr()).end).toBe('stale');
    expect(run(watching(), pr({ isDraft: true, checks: [check('lint', 'failure')] })).news).toEqual(
      [],
    );
  });
});
