import { describe, expect, it } from 'vitest';
import { describePrWatch, prWatchView } from './look';

type Watch = Parameters<typeof describePrWatch>[0];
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
