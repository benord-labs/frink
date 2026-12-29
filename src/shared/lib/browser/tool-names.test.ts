import { describe, expect, it } from 'vitest';
import { reviewedInAuto } from './tool-names';

describe('reviewedInAuto', () => {
  it('names the calls that reach a site or give out a job, on Frink’s own server only', () => {
    expect(reviewedInAuto('mcp__frink__browser_open')).toBe(true);
    expect(reviewedInAuto('mcp__frink__browser_act')).toBe(true);
    expect(reviewedInAuto('mcp__frink__ask_agent')).toBe(true);
    expect(reviewedInAuto('mcp__frink__check_agent')).toBe(false);
    expect(reviewedInAuto('mcp__other__ask_agent')).toBe(false);
    expect(reviewedInAuto('mcp__frink__browser_snapshot')).toBe(false);
    expect(reviewedInAuto('mcp__other__browser_open')).toBe(false);
    expect(reviewedInAuto('Bash')).toBe(false);
  });
});
