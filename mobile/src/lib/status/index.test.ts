import { describe, expect, it } from 'vitest';
import { lastReachedLine } from './index';

describe('lastReachedLine', () => {
  const now = new Date(2026, 8, 29, 14, 30);
  const line = (day: number) => lastReachedLine(new Date(2026, 8, day, 9, 5).getTime(), now);

  it('gives the time, and the day once that is not today', () => {
    expect(line(29)).toMatch(/^Last reached at \D*0?9\D05/);
    expect(line(28)).toMatch(/^Last reached yesterday at 0?9\D05/);
    expect(line(12)).toMatch(/^Last reached on \D*12\D* at 0?9\D05/);
  });
});
