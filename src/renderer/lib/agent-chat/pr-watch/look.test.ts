import { describe, expect, it } from 'vitest';
import { describePrWatch, prWatchGroupView, prWatchView } from './look';
import type { PrWatch } from './store';

type Watch = Pick<PrWatch, 'status' | 'snapshot' | 'prUrl'>;
type Snapshot = NonNullable<Watch['snapshot']>;

const snapshot = (overrides: Partial<Snapshot> = {}): Snapshot => ({
  number: 7,
  title: 'Add the thing',
  phase: 'pending',
  failing: [],
  ignored: [],
  ...overrides,
});
const watch = (status: Watch['status'], overrides: Partial<Snapshot> = {}): Watch => ({
  status,
  prUrl: `https://github.com/o/r/pull/${overrides.number ?? 7}`,
  snapshot: snapshot(overrides),
});

describe('describePrWatch', () => {
  it.each([
    [watch('watching'), 'muted', 'Checks running'],
    [watch('watching', { phase: 'failing', failing: ['lint'] }), 'amber', '1 check failing: lint'],
    [watch('watching', { phase: 'conflict' }), 'amber', 'Conflicts with the base branch'],
    [watch('watching', { phase: 'ready' }), 'green', 'Ready to merge'],
    [watch('ended', { phase: 'merged' }), 'purple', 'Merged'],
    [
      watch('paused', { phase: 'merged', note: "The agent didn't start" }),
      'red',
      "The agent didn't start",
    ],
    [
      watch('paused', { phase: 'failing', note: 'CI is still red after 3 fix rounds' }),
      'red',
      'CI is still red after 3 fix rounds',
    ],
    [
      watch('watching', { note: 'GitHub CLI (gh) is signed out.' }),
      'red',
      'GitHub CLI (gh) is signed out.',
    ],
    [watch('stopped', { phase: 'failing' }), 'muted', 'Not watching'],
    [
      watch('ended', { note: 'No push for 3 days, so Frink stopped watching.' }),
      'muted',
      'No push for 3 days, so Frink stopped watching.',
    ],
  ])('reads %o as %s "%s"', (input, tone, label) => {
    expect(describePrWatch(input)).toEqual({ tone, label });
  });

  it('says which failures it is not counting because the base branch has them too', () => {
    expect(describePrWatch(watch('watching', { phase: 'ready', ignored: ['canary'] })).label).toBe(
      'Ready to merge · Not counted, also failing on the base branch: canary',
    );
  });
});

describe('prWatchView', () => {
  it('hides a stopped watch or one that ended without merging until hover', () => {
    expect(prWatchView(watch('stopped')).quiet).toBe(true);
    expect(prWatchView(watch('ended', { phase: 'closed' }))).toMatchObject({
      quiet: true,
      icon: 'closed',
    });
    expect(prWatchView(watch('ended', { phase: 'merged' }))).toMatchObject({
      quiet: false,
      icon: 'merged',
    });
    expect(prWatchView(watch('watching', { phase: 'failing' })).quiet).toBe(false);
  });

  it('offers Stop while it runs or is paused, and Resume or Watch again once stopped', () => {
    expect(prWatchView(watch('watching'))).toMatchObject({ canStop: true, resumeLabel: null });
    expect(prWatchView(watch('paused'))).toMatchObject({
      canStop: true,
      resumeLabel: 'Resume watching',
    });
    expect(prWatchView(watch('stopped'))).toMatchObject({
      canStop: false,
      resumeLabel: 'Watch again',
    });
    expect(prWatchView(watch('ended', { phase: 'merged' }))).toMatchObject({
      canStop: false,
      resumeLabel: null,
    });
    expect(prWatchView(watch('watching', { phase: 'ready' })).title).toBe('PR #7 · Ready to merge');
  });
});

describe('prWatchGroupView', () => {
  it('lets the most urgent PR in a chat set the icon, and lists every PR', () => {
    const group = prWatchGroupView([
      watch('watching', { number: 41, phase: 'ready' }),
      watch('watching', { number: 42, phase: 'failing', failing: ['lint'] }),
    ]);
    expect(group.lead).toMatchObject({ number: 42, tone: 'amber' });
    expect(group.items.map((item) => item.number)).toEqual([41, 42]);
    expect(group.title).toBe('PR #41 · Ready to merge\nPR #42 · 1 check failing: lint');
    expect(group.quiet).toBe(false);
  });

  it('goes quiet only when every PR in the chat is stopped or closed', () => {
    expect(prWatchGroupView([watch('stopped'), watch('ended', { phase: 'closed' })]).quiet).toBe(
      true,
    );
    expect(prWatchGroupView([watch('stopped'), watch('watching')]).lead.tone).toBe('muted');
  });
});
