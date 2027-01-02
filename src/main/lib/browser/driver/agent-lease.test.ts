import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentLeaseTable, LEASE_GRACE_MS, type LeaseTarget } from './agent-lease';

function fakePage(): LeaseTarget & { throttling: boolean[] } {
  const throttling: boolean[] = [];
  return {
    throttling,
    setBackgroundThrottling: (allowed) => throttling.push(allowed),
    isDestroyed: () => false,
  };
}

describe('AgentLeaseTable', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('keeps throttling off until the last of two executions releases, then restores it after the grace period', () => {
    const lease = new AgentLeaseTable();
    const page = fakePage();
    lease.acquire(page, 'exec-a');
    lease.acquire(page, 'exec-b');
    lease.acquire(page, 'exec-a');
    expect(page.throttling).toEqual([false]);

    lease.release('exec-a');
    vi.advanceTimersByTime(LEASE_GRACE_MS * 2);
    expect(page.throttling).toEqual([false]);
    expect(lease.isHeld(page)).toBe(true);
    expect(lease.isHeld(page, true)).toBe(true);

    lease.release('exec-b');
    vi.advanceTimersByTime(LEASE_GRACE_MS - 1);
    expect(lease.isHeld(page)).toBe(true);
    expect(lease.isHeld(page, true)).toBe(false);
    expect(page.throttling).toEqual([false]);
    vi.advanceTimersByTime(1);
    expect(page.throttling).toEqual([false, true]);
    expect(lease.isHeld(page)).toBe(false);
  });

  it('cancels a pending restore when an execution comes back within the grace period', () => {
    const lease = new AgentLeaseTable();
    const page = fakePage();
    lease.acquire(page, 'exec-a');
    lease.release('exec-a');
    vi.advanceTimersByTime(LEASE_GRACE_MS / 2);
    lease.acquire(page, 'exec-b');
    vi.advanceTimersByTime(LEASE_GRACE_MS * 2);
    expect(page.throttling).toEqual([false]);
    expect(lease.isHeld(page)).toBe(true);
  });
});
