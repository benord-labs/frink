import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it } from 'vitest';
import { type LimitReset, limitResetTracker } from './limit-reset';

type Info = { status: string; rateLimitType: string; resetsAt?: number; overageStatus?: string };

const event = (info: Info) => ({ type: 'rate_limit_event', rate_limit_info: info });
const rejected = (rateLimitType: string, resetsAt: number, overageStatus?: string) =>
  event({ status: 'rejected', rateLimitType, resetsAt, overageStatus });

function limitAfter(...frames: object[]): LimitReset {
  const tracker = limitResetTracker();
  for (const frame of frames) {
    // SAFETY: the tracker reads only the fields these frames set, as the CLI sends them.
    tracker.note(frame as SDKMessage);
  }
  return tracker.reset();
}

const resetAfter = (...frames: object[]): number | null => limitAfter(...frames).resetsAt;

describe('limitResetTracker', () => {
  it('waits for the latest of several blocked windows, since all must clear', () => {
    expect(resetAfter(rejected('five_hour', 100), rejected('seven_day', 900))).toBe(900_000);
  });

  it("never waits for another model's weekly window, such as an Opus subagent's", () => {
    const reply = (model: string, parent: string | null) => ({
      type: 'assistant',
      parent_tool_use_id: parent,
      message: { model, content: [] },
    });
    const frames = [reply('claude-sonnet-5-5', null), reply('claude-opus-5-5', 'toolu_sub')];
    expect(resetAfter(...frames, rejected('seven_day_opus', 900), rejected('five_hour', 100))).toBe(
      100_000,
    );
    expect(resetAfter(reply('claude-opus-5-5', null), rejected('seven_day_opus', 900))).toBe(
      900_000,
    );
  });

  it("keeps an Opus chat's model past the CLI's <synthetic> blocked reply, and says whose window holds it", () => {
    const opus = {
      type: 'assistant',
      parent_tool_use_id: null,
      message: { model: 'claude-opus-5-5' },
    };
    const blocked = (rateLimitType: string, resetsAt: number) => ({
      type: 'assistant',
      parent_tool_use_id: null,
      message: { model: '<synthetic>', content: [] },
      error: 'rate_limit',
      api_error_params: { rate_limit_info: { status: 'rejected', rateLimitType, resetsAt } },
    });
    expect(limitAfter(opus, blocked('five_hour', 100), blocked('seven_day_opus', 900))).toEqual({
      resetsAt: 900_000,
      perModel: true,
    });
    expect(limitAfter(opus, blocked('five_hour', 900), blocked('seven_day_opus', 100))).toEqual({
      resetsAt: 900_000,
      perModel: false,
    });
    // Both windows hold the chat until then, in whichever order they were reported.
    const tied = { resetsAt: 900_000, perModel: false };
    const [shared, scoped] = [blocked('five_hour', 900), blocked('seven_day_opus', 900)];
    expect(limitAfter(opus, shared, scoped)).toEqual(tied);
    expect(limitAfter(opus, scoped, shared)).toEqual(tied);
  });

  it('forgets a window the provider allows again', () => {
    const allowed = event({ status: 'allowed', rateLimitType: 'seven_day' });
    expect(resetAfter(rejected('five_hour', 100), rejected('seven_day', 900), allowed)).toBe(
      100_000,
    );
  });

  it('does not count a window that paid overage keeps open', () => {
    expect(resetAfter(rejected('five_hour', 100, 'allowed'))).toBeNull();
  });

  it('reads the blocked reply, which repeats the limit the throttled frames leave out', () => {
    const info = { status: 'rejected', rateLimitType: 'five_hour', resetsAt: 300 };
    const reply = {
      type: 'assistant',
      error: 'rate_limit',
      api_error_params: { rate_limit_info: info },
    };
    expect(resetAfter(reply)).toBe(300_000);
  });

  it('keeps a reset a later blocked reply leaves out', () => {
    const reply = {
      type: 'assistant',
      error: 'rate_limit',
      api_error_params: { rate_limit_info: { status: 'rejected', rateLimitType: 'five_hour' } },
    };
    expect(resetAfter(rejected('five_hour', 100), reply)).toBe(100_000);
  });

  it('says nothing when a blocked window gives no reset', () => {
    const unknown = event({ status: 'rejected', rateLimitType: 'seven_day' });
    expect(resetAfter(rejected('five_hour', 100), unknown)).toBeNull();
  });
});
