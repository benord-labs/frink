import { describe, expect, it } from 'vitest';
import type { RateLimitSnapshot } from '../../../shared/types/rate-limit';
import { createPlanUsageCache, planUsageClock } from './plan-usage-cache';

function countingCache() {
  const probe = { reads: 0, failing: false };
  const cache = createPlanUsageCache<void>(async (): Promise<RateLimitSnapshot> => {
    if (probe.failing) throw new Error('offline');
    probe.reads += 1;
    return {
      windows: {},
      subscriptionType: null,
      email: null,
      available: true,
      updatedAt: probe.reads,
    };
  }, 'test');
  return { cache, probe };
}

describe('createPlanUsageCache fresh', () => {
  it('shares one read between chats asking at the same moment', async () => {
    const { cache, probe } = countingCache();
    planUsageClock.now = () => 0;
    await Promise.all([cache.fresh(undefined, 'me', 60_000), cache.fresh(undefined, 'me', 60_000)]);
    expect(probe.reads).toBe(1);
  });

  it('reads again once the last read is older than asked, even inside the usual TTL', async () => {
    const { cache, probe } = countingCache();
    planUsageClock.now = () => 0;
    await cache.get(undefined, 'me');
    planUsageClock.now = () => 61_000;
    expect((await cache.fresh(undefined, 'me', 60_000))?.updatedAt).toBe(2);
    expect(probe.reads).toBe(2);
  });

  it('never answers with a slow read that started too long ago', async () => {
    const { cache, probe } = countingCache();
    planUsageClock.now = () => 0;
    const slow = cache.get(undefined, 'me');
    planUsageClock.now = () => 70_000;
    const fresh = cache.fresh(undefined, 'me', 60_000);
    await slow;
    expect((await fresh)?.updatedAt).toBe(2);
    expect(probe.reads).toBe(2);
  });

  it('has no answer when its read fails, while get still shows the last one', async () => {
    const { cache, probe } = countingCache();
    planUsageClock.now = () => 0;
    await cache.get(undefined, 'me');
    planUsageClock.now = () => 61_000;
    probe.failing = true;
    expect(await cache.fresh(undefined, 'me', 60_000)).toBeNull();
    expect((await cache.get(undefined, 'me'))?.updatedAt).toBe(1);
  });
});
