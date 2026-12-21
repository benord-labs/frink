import { afterEach, describe, expect, it, vi } from 'vitest';
import { planUsageClock } from '../../provider/plan-usage-cache';
import { claudePlanLimitReset, claudeTurnPlan } from './limit-reset';
import { claudePlanUsage, claudeUsageDeps } from './refresh';

const NOW = Date.parse('2026-12-19T10:00:00Z');
const full = (resets_at: string) => ({ utilization: 100, resets_at });

afterEach(() => claudePlanUsage.reset());

describe('claudePlanLimitReset', () => {
  it("reads when the chat's full plan windows reset, one probe for chats asking together", async () => {
    planUsageClock.now = () => NOW;
    const probe = vi.spyOn(claudeUsageDeps, 'probe').mockResolvedValue({
      subscription_type: 'max',
      rate_limits_available: true,
      rate_limits: {
        five_hour: full('2026-12-19T13:00:00Z'),
        seven_day: { utilization: 40, resets_at: null },
      },
    });
    const login = { token: null, isApiKey: false, label: 'me@example.com' };
    const [reset] = await Promise.all([
      claudePlanLimitReset(login, null),
      claudePlanLimitReset(login, null),
    ]);
    expect(reset).toBe(Date.parse('2026-12-19T13:00:00Z'));
    expect(probe).toHaveBeenCalledTimes(1);
  });

  it('names who was signed in when the turn started, and no one for an API key', () => {
    const login = { token: null, isApiKey: false, label: 'Claude', login: 'account/org' };
    expect(claudeTurnPlan(login, null).account).toBe('account/org');
    expect(claudeTurnPlan({ token: 'k', isApiKey: true, label: null }, null).account).toBeNull();
  });

  it('never probes for an API key, which has no plan windows', async () => {
    const probe = vi.spyOn(claudeUsageDeps, 'probe');
    expect(
      await claudePlanLimitReset({ token: 'k', isApiKey: true, label: null }, null),
    ).toBeNull();
    expect(probe).not.toHaveBeenCalled();
  });
});
