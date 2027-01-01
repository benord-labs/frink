import { describe, expect, it } from 'vitest';
import { comingWhen, pastTime, pastWhen, taskSays, taskTime } from '.';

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

  it('names the year of a day that is far off', () => {
    const on = (year: number, month: number) =>
      comingWhen(new Date(year, month, 12).getTime(), NOW);
    expect(on(2027, 5)).toMatch(/2027/);
    expect(on(2026, 11)).not.toMatch(/2026/);
    expect(on(2027, 0)).not.toMatch(/2027/);
  });

  it('goes by the calendar day, not by 24 hours', () => {
    expect(comingWhen(at(11, 0, 5), at(10, 23, 55))).toMatch(/^Tomorrow/);
  });
});

describe('taskTime', () => {
  const task = { isWatching: false, isOwn: false, nextAt: at(10, 18) };
  it('says when it runs, or why no time stands there', () => {
    expect(taskTime(task, NOW)).toMatch(/^Today/);
    expect(taskTime({ ...task, isWatching: true }, NOW)).toBe('Watching');
    expect(taskTime({ ...task, isWatching: true, nextAt: null }, NOW)).toBe('Paused');
    expect(taskTime({ ...task, nextAt: null, whenSays: 'When a lamp sells' }, NOW)).toBe(
      'When a lamp sells',
    );
  });

  it('waits past its time only when the bot set it for itself', () => {
    const past = { ...task, nextAt: at(10, 3) };
    expect(taskTime({ ...past, isOwn: true }, NOW)).toBe('Waiting');
    expect(taskTime({ ...task, isOwn: true }, NOW)).toMatch(/^Today/);
    expect(taskTime(past, NOW)).toMatch(/^Today/);
  });

  it('says whose idea it was, or what it waits for', () => {
    const whenSays = 'When a lamp sells';
    expect(taskSays({ isOwn: true })).toBe('I set this myself');
    expect(taskSays({ isOwn: false, whenSays })).toBe(whenSays);
    expect(taskSays({ isOwn: false })).toBeUndefined();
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
