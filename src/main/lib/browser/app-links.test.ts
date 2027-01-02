import { afterEach, describe, expect, it, vi } from 'vitest';
import { recentClicks } from './app-links';

afterEach(() => {
  vi.useRealTimers();
});

describe('recentClicks', () => {
  it('lets one click answer for one page, and only for a moment', () => {
    vi.useFakeTimers();
    const clicks = recentClicks();
    expect(clicks.take()).toBe(false);
    clicks.note({ type: 'mouseDown' });
    expect([clicks.take(), clicks.take()]).toEqual([true, false]);
    clicks.note({ type: 'mouseDown' });
    vi.advanceTimersByTime(1_000);
    expect(clicks.take()).toBe(false);
  });

  it('takes Enter or Space on a link or button for a click, and not a letter typed', () => {
    const clicks = recentClicks();
    clicks.note({ type: 'rawKeyDown' });
    clicks.noteKey({ type: 'keyDown', key: 'a' });
    expect([clicks.isRecent(), clicks.take()]).toEqual([true, false]);
    for (const key of ['Enter', ' ']) {
      clicks.noteKey({ type: 'keyDown', key });
      expect(clicks.take()).toBe(true);
    }
  });
});
