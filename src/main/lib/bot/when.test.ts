import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { BotRoutineWhen } from '../../../shared/types/bot';
import { startBot, stopBot } from '.';
import { callHomeTool } from './home/tools';
import { checkRoutines, saveRoutine } from './routines';
import { resetBotScopesForTests } from './scope';
import { jobsIn, shownJobs } from './store';
import { TestHost } from './test-host';
import { dueTime, nextTime, repeatSchemas, timeOfDay } from './when';

const at = (month: number, day: number, hour = 12, year = 2026) =>
  new Date(year, month - 1, day, hour).getTime();
const weekly = (...days: Extract<BotRoutineWhen, { kind: 'weekly' }>['days']) =>
  ({ kind: 'weekly', days, time: '19:00' }) satisfies BotRoutineWhen;
const bins = weekly('tue');
const monthly = (day: number) => ({ kind: 'monthly', day, time: '09:00' }) as const;

describe('a time each week', () => {
  // 31 December 2026 is a Thursday.
  const thursday = at(12, 31);
  it('is on the day asked for, before and after now', () => {
    expect(timeOfDay(weekly('tue'), thursday, 'next')).toBe(at(1, 5, 19, 2027));
    expect(timeOfDay(weekly('tue'), thursday, 'last')).toBe(at(12, 29, 19));
  });

  it('is the nearest of several days, and today only while it is to come', () => {
    expect(timeOfDay(weekly('mon', 'thu'), thursday, 'next')).toBe(at(12, 31, 19));
    expect(timeOfDay(weekly('mon', 'thu'), at(12, 31, 20), 'next')).toBe(at(1, 4, 19, 2027));
  });
});

describe('a time every other week', () => {
  const friday = { ...weekly('fri'), time: '17:00', weeks: { every: 2, from: '2027-01-08' } };
  const january = (day: number, hour = 12) => at(1, day, hour, 2027);
  const next = (now: number, when: BotRoutineWhen = friday) => nextTime({ when, since: 0 }, now);

  it('leaves out the week between, from the first day on', () => {
    expect(next(at(12, 31))).toBe(january(8, 17));
    expect(next(january(8, 18))).toBe(january(22, 17));
    expect(next(january(16))).toBe(january(22, 17));
  });

  it('is not due in the week between, nor before its first day', () => {
    const due = (now: number) => dueTime({ when: friday, since: 0 }, now);
    expect(due(at(12, 31))).toBeNull();
    expect(due(january(7))).toBeNull();
    expect(due(january(15, 18))).toBe(january(8, 17));
    expect(due(january(22, 18))).toBe(january(22, 17));
  });

  it('keeps two days of one week together, from Monday to Sunday', () => {
    const both = { ...friday, days: ['fri', 'sun'] } satisfies BotRoutineWhen;
    expect(next(january(8, 18), both)).toBe(january(10, 17));
    expect(next(january(10, 18), both)).toBe(january(22, 17));
  });

  it('goes on after one that is left out', () => {
    const skips = [{ from: '2027-01-22', until: '2027-01-23' }];
    expect(nextTime({ when: friday, since: 0, skips }, january(16))).toBe(at(2, 5, 17, 2027));
  });

  it('keeps count over a year with changes of the clocks', () => {
    vi.stubEnv('TZ', 'Europe/London');
    let now = january(1);
    const days = Array.from({ length: 27 }, () => (now = next(now)!)).map((time) => new Date(time));
    vi.unstubAllEnvs();
    const apart = days.slice(1).map((day, i) => Math.round((+day - +days[i]) / 86_400_000));
    expect(new Set(apart)).toEqual(new Set([14]));
  });
});

describe('a time each month', () => {
  it('is on that date', () => {
    expect(timeOfDay(monthly(1), at(12, 31), 'next')).toBe(at(1, 1, 9, 2027));
    expect(timeOfDay(monthly(1), at(12, 31), 'last')).toBe(at(12, 1, 9));
  });

  it('is on the last day of a month that is too short for it, and never in the next', () => {
    expect(timeOfDay(monthly(31), at(2, 1), 'next')).toBe(at(2, 28, 9));
    expect(timeOfDay(monthly(30), at(2, 1, 12, 2028), 'next')).toBe(at(2, 29, 9, 2028));
    expect(timeOfDay(monthly(31), at(2, 28), 'next')).toBe(at(3, 31, 9));
    expect(timeOfDay(monthly(31), at(4, 1), 'next')).toBe(at(4, 30, 9));
  });
});

describe('a time in some months of the year', () => {
  const yearly = (month: number, day: number) => ({ ...monthly(day), months: [month] });

  it('is once a year, or every few months', () => {
    expect(timeOfDay(yearly(3, 12), at(3, 12), 'next')).toBe(at(3, 12, 9, 2027));
    expect(timeOfDay(yearly(3, 12), at(3, 12), 'last')).toBe(at(3, 12, 9));
    const quarterly = { ...monthly(31), months: [3, 6, 9, 12] };
    expect(timeOfDay(quarterly, at(4, 1), 'next')).toBe(at(6, 30, 9));
  });

  it('comes every year for 29 February', () => {
    const next = (now: number) => timeOfDay(yearly(2, 29), now, 'next');
    expect(next(at(12, 31))).toBe(at(2, 28, 9, 2027));
    expect(next(at(2, 28, 9, 2027))).toBe(at(2, 29, 9, 2028));
  });
});

describe('a time that is left out', () => {
  const skip = { from: '2027-01-01', until: '2027-01-03' };
  const plants = {
    when: { kind: 'daily', time: '19:00' } as const,
    since: at(12, 30),
    skips: [skip],
  };

  it('leaves what comes before and after it', () => {
    expect(nextTime(plants, at(12, 31))).toBe(at(12, 31, 19));
    expect(nextTime(plants, at(12, 31, 20))).toBe(at(1, 3, 19, 2027));
    expect(dueTime(plants, at(12, 31, 20))).toBe(at(12, 31, 19));
    // The one before it, which the caller knows has come.
    expect(dueTime(plants, at(1, 2, 20, 2027))).toBe(at(12, 31, 19));
    expect(dueTime(plants, at(1, 3, 20, 2027))).toBe(at(1, 3, 19, 2027));
  });

  it('leaves out two that stand apart, and two in a row', () => {
    const other = (from: number) => ({ from: `2027-01-0${from}`, until: `2027-01-0${from + 1}` });
    const apart = { ...plants, skips: [skip, other(4)] };
    expect(nextTime(apart, at(1, 1, 5, 2027))).toBe(at(1, 3, 19, 2027));
    expect(nextTime(apart, at(1, 3, 20, 2027))).toBe(at(1, 5, 19, 2027));
    expect(nextTime({ ...plants, skips: [skip, other(3)] }, at(1, 1, 5, 2027))).toBe(
      at(1, 4, 19, 2027),
    );
  });

  it('keeps the steps of one that comes every few minutes', () => {
    const hourly = { ...plants, when: { kind: 'every', minutes: 60 } } as const;
    expect(nextTime(hourly, at(1, 1, 5, 2027))).toBe(at(1, 3, 0, 2027));
    expect(dueTime(hourly, at(1, 1, 5, 2027))).toBeNull();
  });

  it('stays the same days when the computer is in another time zone', () => {
    vi.stubEnv('TZ', 'America/New_York');
    expect(nextTime(plants, at(1, 1, 5, 2027))).toBe(at(1, 3, 19, 2027));
    vi.stubEnv('TZ', 'Asia/Tokyo');
    expect(nextTime(plants, at(1, 1, 5, 2027))).toBe(at(1, 3, 19, 2027));
    vi.unstubAllEnvs();
  });
});

describe('when the clocks change', () => {
  beforeEach(() => vi.stubEnv('TZ', 'Europe/London'));
  afterEach(() => vi.unstubAllEnvs());

  it('keeps its time, also when a day on the way skips that hour', () => {
    // On Sunday 29 March 2026, 01:30 does not exist there.
    const night = { ...bins, time: '01:30' };
    const next = new Date(nextTime({ when: night, since: 0 }, at(3, 26))!);
    expect([next.getDate(), next.getHours(), next.getMinutes()]).toEqual([31, 1, 30]);
    expect(new Date(2026, 2, 29, 1, 30).getHours()).toBe(2);
  });
});

it('never comes at a kind of repeat that only a later version knows', () => {
  for (const kind of ['yearly', 'moon']) {
    // SAFETY: what a later version may have saved, which the types of this one cannot hold.
    const when = JSON.parse(`{"kind":"${kind}","time":"09:00","day":1}`) as BotRoutineWhen;
    expect(nextTime({ when, since: 0 }, at(12, 31))).toBeNull();
    expect(dueTime({ when, since: 0 }, at(12, 31))).toBeNull();
  }
  // SAFETY: as above, for one with no time of day.
  const when = JSON.parse('{"kind":"tides"}') as BotRoutineWhen;
  expect(nextTime({ when, since: 0 }, at(12, 31))).toBeNull();
});

it('takes no day that is none', () => {
  const repeats = z.union(repeatSchemas);
  expect(repeats.safeParse(bins).success).toBe(true);
  expect(repeats.safeParse(monthly(31)).success).toBe(true);
  expect(repeats.safeParse({ ...bins, weeks: { every: 2, from: '2027-01-05' } }).success).toBe(
    true,
  );
  expect(repeats.safeParse({ ...bins, weeks: { every: 1, from: '2027-01-05' } }).success).toBe(
    false,
  );
  expect(repeats.safeParse({ ...monthly(12), months: [3] }).success).toBe(true);
  const months = [[], [0], [13]].map((each) => ({ ...monthly(12), months: each }));
  for (const wrong of [
    weekly(),
    { ...bins, days: ['someday'] },
    monthly(0),
    monthly(32),
    ...months,
  ]) {
    expect(repeats.safeParse(wrong).success).toBe(false);
  }
});

describe('a reminder that comes each week or month', () => {
  let host: TestHost;
  beforeEach(async () => {
    host = new TestHost();
    host.now = at(12, 31);
    await startBot();
  });
  afterEach(async () => {
    await stopBot();
    resetBotScopesForTests();
  });
  const bin = {
    name: 'Bins',
    instructions: 'Put the bins out.',
    sites: [],
    appIds: [],
    isReminder: true,
  };
  const remind = (when: BotRoutineWhen) => saveRoutine({ ...bin, when });
  const told = () => shownJobs(host.db).map(({ summary }) => summary);
  const look = (time: number) => {
    host.now = time;
    checkRoutines();
  };

  it('comes on its day alone, and starts no AI', () => {
    remind(bins);
    for (const day of [1, 2, 3, 4]) look(at(1, day, 19, 2027));
    expect(told()).toEqual([]);
    look(at(1, 5, 19, 2027));
    look(at(1, 6, 19, 2027));
    expect(told()).toEqual(['Put the bins out.']);
    expect(host.sent).toEqual([]);
  });

  it('still comes when Frink was closed for two days, as the next is far off', () => {
    remind(monthly(1));
    look(at(1, 3, 9, 2027));
    expect(told()).toEqual(['Sorry, this is late: Put the bins out.']);
  });

  it.each([
    [7 * 24 * 60, ['Sorry, this is late: Put the bins out.']],
    [24 * 60, []],
  ])('so does one set as every %i minutes only if that is days', (minutes, words) => {
    remind({ kind: 'every', minutes });
    look(at(12, 31) + minutes * 60_000 + 14 * 3_600_000);
    expect(told()).toEqual(words);
  });

  const birthday = { ...monthly(12), months: [3] };

  it('comes however late when it is for one month of the year, and once', () => {
    remind(birthday);
    for (const month of [4, 5, 6]) look(at(month, 20, 9, 2027));
    expect(told()).toEqual(['Sorry, this is late. It was for 12 March: Put the bins out.']);
    look(at(3, 12, 9, 2028));
    expect(told()).toHaveLength(2);
  });

  it('comes the day after one that was told months late', () => {
    remind({ ...monthly(1), months: [3, 6] });
    look(at(5, 31, 12, 2027));
    look(at(6, 1, 9, 2027));
    expect(told()).toHaveLength(2);
  });

  it('is told as missed, once, when it is work for one month of the year', () => {
    saveRoutine({ ...bin, when: birthday, isReminder: false, sites: 'any' });
    for (const month of [4, 5]) look(at(month, 20, 9, 2027));
    expect(told()).toEqual(['Frink was closed or I was asleep when this was due.']);
    expect(host.sent).toEqual([]);
  });

  it('does not come late for a year that was left out', async () => {
    const id = remind(birthday);
    const leaveOut = (day: string) =>
      callHomeTool({ name: 'skip', arguments: { id, first: day, last: day } });
    await leaveOut('2027-03-12');
    host.now = at(4, 20, 9, 2027);
    await leaveOut('2027-06-01');
    look(at(4, 21, 9, 2027));
    expect(told()).toEqual([]);
    look(at(3, 12, 9, 2028));
    expect(told()).toEqual(['Put the bins out.']);
  });

  it('does not come late for a year that was left out long ago, once another is', async () => {
    host.now = at(1, 5, 9, 2026);
    const id = remind(birthday);
    const leaveOut = (day: string) =>
      callHomeTool({ name: 'skip', arguments: { id, first: day, last: day } });
    await leaveOut('2026-03-12');
    await leaveOut('2027-03-12');
    look(at(6, 1, 9, 2027));
    await leaveOut('2028-03-12');
    look(at(6, 2, 9, 2027));
    look(at(6, 2, 9, 2028));
    expect(told()).toEqual([]);
    look(at(3, 12, 9, 2029));
    expect(told()).toEqual(['Put the bins out.']);
  });

  it('keeps this year for work whose words change before it starts', () => {
    const work = { ...bin, when: birthday, isReminder: false, sites: 'any' as const };
    const id = saveRoutine(work);
    const words = () => jobsIn(host.db, ['queued']).map(({ instructions }) => instructions);
    const change = (instructions: string, when: BotRoutineWhen = birthday) =>
      saveRoutine({ ...work, id, instructions, when });
    look(at(3, 12, 9, 2027));
    expect(words()).toHaveLength(1);
    // While its run waits for its turn, and again before the next look.
    change('Post the card.');
    change('Post the big card.');
    // Also once it waited for longer than it would be made up for.
    for (const now of [at(3, 12, 10, 2027), at(3, 17, 10, 2027)]) {
      look(now);
      expect(words()).toEqual([expect.stringMatching(/^Post the big card\./)]);
    }
    change('Post a letter.');
    look(at(3, 17, 11, 2027));
    expect(words()).toEqual([expect.stringMatching(/^Post a letter\./)]);
    // On another day it is another task, and this year's is over.
    change('Post the big card.', { ...birthday, day: 11 });
    look(at(3, 17, 12, 2027));
    expect(words()).toEqual([]);
  });

  it('tells it at once when waiting work becomes only a reminder', () => {
    const work = { ...bin, when: birthday, isReminder: false, sites: 'any' as const };
    const id = saveRoutine(work);
    look(at(3, 12, 9, 2027));
    host.now = at(3, 17, 9, 2027);
    saveRoutine({ ...work, id, isReminder: true });
    look(at(3, 17, 10, 2027));
    expect(jobsIn(host.db, ['queued'])).toEqual([]);
    expect(told()).toEqual(['Sorry, this is late. It was for 12 March: Put the bins out.']);
  });

  it('does not come twice when its words change after it came', () => {
    const id = remind(birthday);
    look(at(3, 12, 9, 2027));
    saveRoutine({ ...bin, id, when: birthday, instructions: 'Water the plants.' });
    look(at(3, 12, 10, 2027));
    expect(told()).toEqual(['Put the bins out.']);
  });

  it.each(['America/New_York', 'Asia/Tokyo'])('does not come again after a move to %s', (zone) => {
    vi.stubEnv('TZ', 'Europe/London');
    remind(birthday);
    look(at(3, 12, 9, 2027));
    vi.stubEnv('TZ', zone);
    // Later the same day, when that time comes again where they are now, and months on.
    for (const hours of [5, 5]) look(host.now + hours * 3_600_000);
    look(at(7, 1, 9, 2027));
    vi.unstubAllEnvs();
    expect(told()).toEqual(['Put the bins out.']);
  });

  it('does not come for the day it was saved on, or saved again, after a move that day', () => {
    vi.stubEnv('TZ', 'Europe/London');
    host.now = at(3, 12, 10, 2027);
    remind(birthday);
    const id = remind(monthly(12));
    saveRoutine({ ...bin, id, when: monthly(12), instructions: 'Water the plants.' });
    vi.stubEnv('TZ', 'America/New_York');
    look(at(3, 14, 9, 2027));
    vi.unstubAllEnvs();
    expect(told()).toEqual([]);
  });

  it('comes the day after it ran when the owner moves it there', () => {
    const id = remind(monthly(1));
    look(at(1, 1, 9, 2027));
    saveRoutine({ ...bin, id, when: monthly(2) });
    look(at(1, 2, 9, 2027));
    expect(told()).toHaveLength(2);
  });

  it('is let go after three days', () => {
    remind(monthly(1));
    look(at(1, 4, 10, 2027));
    expect(told()).toEqual([]);
  });
});
