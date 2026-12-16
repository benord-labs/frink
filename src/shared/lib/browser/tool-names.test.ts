import { describe, expect, it } from 'vitest';
import { browserCallReachesSite } from './tool-names';

describe('browserCallReachesSite', () => {
  it('names the calls that can reach or change a site, on Frink’s own server only', () => {
    expect(browserCallReachesSite('mcp__frink__browser_open')).toBe(true);
    expect(browserCallReachesSite('mcp__frink__browser_act')).toBe(true);
    expect(browserCallReachesSite('mcp__frink__browser_snapshot')).toBe(false);
    expect(browserCallReachesSite('mcp__other__browser_open')).toBe(false);
    expect(browserCallReachesSite('Bash')).toBe(false);
  });
});
