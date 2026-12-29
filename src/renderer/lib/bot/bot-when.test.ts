import { describe, expect, it } from 'vitest';
import { comingWhen, pastTime, pastWhen } from './bot-when';

const at = (day: number, hour: number, minute = 0): number =>
  new Date(2026, 5, day, hour, minute).getTime();
const NOW = at(10, 12);

describe('comingWhen', () => {
  it('names today, tomorrow, the weekday, then the date', () => {
    expect(comingWhen(at(10, 18), NOW)).toMatch(/^Today (6pm|18:00)$/);
    expect(comingWhen(at(11, 8, 30), NOW)).toMatch(/^Tomorrow (8:30am|0?8:30)$/);
    expect(comingWhen(at(12, 8), NOW)).toMatch(/^Fri (8am|0?8:00)$/);
    expect(comingWhen(at(20, 8), NOW)).toMatch(/20/);
  });

  it('goes by the calendar day, not by 24 hours', () => {
    expect(comingWhen(at(11, 0, 5), at(10, 23, 55))).toMatch(/^Tomorrow/);
  });
});

describe('pastWhen', () => {
  it('names the moment, the time, the weekday, then the date', () => {
    expect(pastWhen(NOW - 5000, NOW)).toBe('Now');
    expect(pastWhen(at(10, 8), NOW)).toMatch(/^(8am|0?8:00)$/);
    expect(pastWhen(at(8, 8), NOW)).toBe('Mon');
    expect(pastWhen(at(1, 8), NOW)).toMatch(/1/);
  });

  it('can name the time of what just happened too', () => {
    expect(pastTime(NOW, NOW)).toMatch(/^(12pm|12:00)$/);
  });
});
