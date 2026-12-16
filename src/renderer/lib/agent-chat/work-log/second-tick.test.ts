// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { subscribeSecondTick, tickTextContent } from './second-tick';

describe('subscribeSecondTick', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('runs one shared clock, only while something is subscribed', () => {
    const first = vi.fn();
    const second = vi.fn();
    const stopFirst = subscribeSecondTick(first);
    const stopSecond = subscribeSecondTick(second);
    expect(vi.getTimerCount()).toBe(1);

    vi.advanceTimersByTime(2000);
    expect(first).toHaveBeenCalledTimes(2);
    expect(second).toHaveBeenCalledTimes(2);

    stopFirst();
    expect(vi.getTimerCount()).toBe(1);
    stopSecond();
    expect(vi.getTimerCount()).toBe(0);

    vi.advanceTimersByTime(2000);
    expect(second).toHaveBeenCalledTimes(2);
  });
});

describe('tickTextContent', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 10_000 });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('writes the text at once, rewrites it each second, and stops when released', () => {
    const node = document.createElement('span');
    const stop = tickTextContent(node, (nowMs) => `${nowMs / 1000}s`);
    expect(node.textContent).toBe('10s');

    vi.advanceTimersByTime(1000);
    expect(node.textContent).toBe('11s');

    stop();
    vi.advanceTimersByTime(1000);
    expect(node.textContent).toBe('11s');
  });
});
