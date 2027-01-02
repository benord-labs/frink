import { describe, expect, it } from 'vitest';
import { triggerRulesRouter } from './trigger-rules';

const caller = () => triggerRulesRouter.createCaller({ getWindow: () => null });

describe('triggerRulesRouter — event types', () => {
  it('returns Linear event types for provider contract', async () => {
    const eventTypes = await caller().getEventTypes({ provider: 'linear' });

    expect(eventTypes.map((e) => ({ id: e.id, label: e.label }))).toEqual([
      { id: 'issue_status_changed', label: 'Issue status changed' },
      { id: 'issue_created', label: 'New issue created' },
      { id: 'issue_commented', label: 'Comment added' },
    ]);
  });

  it('lists every catalog provider, so a data-driven row (PostHog) needs no allowlist entry', async () => {
    const eventTypes = await caller().getEventTypes({ provider: 'posthog' });

    expect(eventTypes.map((e) => e.id)).toEqual(['event_matched', 'error_captured']);
    await expect(caller().getEventTypes({ provider: 'not-a-provider' })).rejects.toThrow();
  });
});
