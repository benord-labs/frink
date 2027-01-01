import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startBot, stopBot } from '..';
import type { BotRepeat, BotRoutineWhen } from '../../../../shared/types/bot';
import { setPreference } from '../../db/repos/composer-settings';
import { callHomeTool } from '../home/tools';
import { assertFits, checkRoutines, comingUp, saveRoutine } from '../routines';
import { resetBotScopesForTests } from '../scope';
import { jobsIn, readRoutines, shownJobs } from '../store';
import { TestHost } from '../test-host';
import { lastRepeat, nextRepeat, repeatSchema } from '.';

const DAY_MS = 86_400_000;
const at = (month: number, day: number, hour = 12, year = 2027) =>
  new Date(year, month - 1, day, hour).getTime();
const rule = (cron: string, more: Partial<BotRepeat> = {}): BotRepeat => ({
  kind: 'repeat',
  cron,
  ...more,
});
const says = (time: number) => new Date(time).toLocaleString('sv').slice(0, 16);
function next(when: BotRepeat, count: number, now = at(1, 1)): string[] {
  const times: number[] = [];
  for (let time = nextRepeat(when, now); time !== null && times.length < count;) {
    times.push(time);
    time = nextRepeat(when, time);
  }
  return times.map(says);
}

// 1 January 2027 is a Friday.
it.each<[string, BotRepeat, string[]]>([
  ['the first Monday', rule('0 9 * * 1#1'), ['2027-01-04 09:00', '2027-02-01 09:00']],
  ['the last Friday', rule('0 9 * * 5#L'), ['2027-01-29 09:00', '2027-02-26 09:00']],
  ['two dates a month', rule('0 9 1,15 * *'), ['2027-01-15 09:00', '2027-02-01 09:00']],
  ['twice a day', rule('0 9,18 * * *'), ['2027-01-01 18:00', '2027-01-02 09:00']],
  [
    'every 2 hours of a working day',
    rule('0 9-17/2 * * 1-5'),
    ['2027-01-01 13:00', '2027-01-01 15:00', '2027-01-01 17:00', '2027-01-04 09:00'],
  ],
  [
    'every 10 days',
    rule('0 9 * * *', { step: { count: 10, unit: 'days' }, from: '2027-01-05' }),
    ['2027-01-05 09:00', '2027-01-15 09:00', '2027-01-25 09:00', '2027-02-04 09:00'],
  ],
  [
    'every 2 years',
    rule('0 9 1 6 *', { step: { count: 24, unit: 'months' }, from: '2027-06-01' }),
    ['2027-06-01 09:00', '2029-06-01 09:00'],
  ],
  [
    'from a day until another',
    rule('0 9 * * *', { from: '2027-03-01', until: '2027-03-02' }),
    ['2027-03-01 09:00', '2027-03-02 09:00'],
  ],
  [
    'the 15th and 30th, also in February',
    rule('0 9 15,30 * *'),
    ['2027-01-15 09:00', '2027-01-30 09:00', '2027-02-15 09:00', '2027-02-28 09:00'],
  ],
  [
    'a range of dates, without the days after it',
    rule('0 9 28-30 4 *'),
    ['2027-04-28 09:00', '2027-04-29 09:00', '2027-04-30 09:00', '2028-04-28 09:00'],
  ],
  ['the last day of a month', rule('0 9 L * *'), ['2027-01-31 09:00', '2027-02-28 09:00']],
])('comes on %s', (_, when, times) => {
  expect(next(when, times.length)).toEqual(times);
});

it('never comes after its last day, or when its months and its step never meet', () => {
  expect(next(rule('0 9 * * *', { until: '2026-12-31' }), 1)).toEqual([]);
  const never = { step: { count: 12, unit: 'months' }, from: '2027-02-01' } as const;
  expect(next(rule('0 9 1 3 *', never), 1)).toEqual([]);
});

it('looks back as it looks ahead, also over years without the date', () => {
  const leap = rule('0 9 29 2 *');
  expect(lastRepeat(leap, at(1, 1), at(1, 1, 12, 2026))).toBe(at(2, 28, 9, 2026));
  for (const when of [leap, rule('0 9,18 * * *'), rule('*/20 8-9 * * 1#1')]) {
    const since = at(1, 1, 12, 2026);
    let last: number | null = null;
    for (let time = nextRepeat(when, since); time !== null && time <= at(6, 9);)
      time = nextRepeat(when, (last = time));
    expect(lastRepeat(when, at(6, 9), since)).toBe(last);
  }
});

it('goes on through an hour the clocks repeat', () => {
  vi.stubEnv('TZ', 'Europe/London');
  // 01:04 for the second time, on Sunday 31 October 2027.
  const again = Date.UTC(2027, 9, 31, 1, 4);
  expect(next(rule('30 1 * * *'), 1, again)).toEqual(['2027-11-01 01:30']);
  expect(nextRepeat(rule('*/5 * * * *'), again)).toBe(Date.UTC(2027, 9, 31, 2));
  vi.unstubAllEnvs();
});

describe('a rule the bot writes', () => {
  const isTaken = (when: BotRepeat) => repeatSchema.safeParse(when).success;
  it.each([
    '0 9 * * 1-5',
    '0 9,18 * * *',
    '0 9 1,15 * *',
    '0 9 L * *',
    '0 9 * * 1#1',
    '0 9 * * 5#L',
    '*/15 9-17 * * 1-5',
  ])('may be %s', (cron) => {
    expect(isTaken(rule(cron))).toBe(true);
  });

  // Each of these is a rule to cron, but not the one that was meant, or comes without end.
  it.each([
    '0 9 1-7 * 1',
    '0 9 13 * 5',
    '0 9 ? * 1',
    '0 9 */10 * *',
    '* 9 * * *',
    '*/1 * * * *',
    '0 9 12 MAR *',
    '0 0 9 * * *',
    '@daily',
    '0 25 * * *',
    '0 9 32 * *',
  ])('may not be %s', (cron) => {
    expect(isTaken(rule(cron))).toBe(false);
  });

  it('says which day a step of weeks or months is for, and from when it counts', () => {
    const from = '2027-01-05';
    const weeks = { count: 2, unit: 'weeks' } as const;
    const months = { count: 24, unit: 'months' } as const;
    expect(isTaken(rule('0 9 * * 2', { step: weeks, from }))).toBe(true);
    expect(isTaken(rule('0 9 * * 2', { step: weeks }))).toBe(false);
    expect(isTaken(rule('0 9 * * *', { step: weeks, from }))).toBe(false);
    expect(isTaken(rule('0 9 5 1 *', { step: months, from }))).toBe(true);
    expect(isTaken(rule('0 9 * 1 *', { step: months, from }))).toBe(false);
  });
});

describe('a task with a rule', () => {
  let host: TestHost;
  beforeEach(async () => {
    host = new TestHost();
    host.now = at(1, 4);
    await startBot();
  });
  afterEach(async () => {
    await stopBot();
    resetBotScopesForTests();
  });
  const pills = { name: 'Pills', instructions: 'Take a pill.', sites: [], appIds: [] };
  const remind = (when: BotRoutineWhen) => saveRoutine({ ...pills, when, isReminder: true });
  const work = (when: BotRoutineWhen) =>
    saveRoutine({ ...pills, when, sites: 'any', isReminder: false });
  const look = (time: number) => {
    host.now = time;
    checkRoutines();
  };
  const told = () => shownJobs(host.db).length;
  const ids = () => readRoutines(host.db).map(({ id }) => id);
  const skip = (id: string, day: string, back = false) =>
    callHomeTool({ name: 'skip', arguments: { id, first: day, last: day, back } });
  const untilFriday = rule('0 9 * * *', { until: '2027-01-08' });

  it('comes at each time of a day', () => {
    remind(rule('0 9,18 * * *', { from: '2027-01-05' }));
    for (const hour of [9, 12, 18, 20]) look(at(1, 5, hour));
    expect(told()).toBe(2);
  });

  it('goes once its last day is over', () => {
    const id = remind(untilFriday);
    for (const day of [5, 6, 7, 8]) look(at(1, day, 9));
    expect(told()).toBe(4);
    expect(comingUp()).toMatchObject([{ id, whenSays: 'No more times to come', nextAt: null }]);
    look(at(1, 9, 11));
    expect(ids()).toEqual([id]);
    look(at(1, 9, 13));
    expect(ids()).toEqual([]);
  });

  it('has its last run back when that day is left out and then wanted after all', async () => {
    const id = work(untilFriday);
    const open = () => jobsIn(host.db, ['queued', 'running']).length;
    look(at(1, 8, 9));
    await skip(id, '2027-01-08');
    look(at(1, 8, 11));
    expect(open()).toBe(0);
    await skip(id, '2027-01-08', true);
    look(at(1, 8, 12));
    expect(open()).toBe(1);
  });

  it('stays while its last run is not over', () => {
    const id = work(untilFriday);
    look(at(1, 8, 9));
    expect(jobsIn(host.db, ['queued', 'running'])).toHaveLength(1);
    look(at(1, 20));
    expect(ids()).toEqual([id]);
  });

  it('comes on a day that is wanted back after a run with days left out behind it', async () => {
    const id = remind(rule('0 9 * * *'));
    look(at(1, 5, 9));
    for (const day of [6, 7, 8]) await skip(id, `2027-01-0${day}`);
    await skip(id, '2027-01-06', true);
    look(at(1, 6, 9));
    expect(told()).toBe(2);
  });

  it('comes once on a day that is flown west on, when the next is days away', () => {
    vi.stubEnv('TZ', 'Europe/London');
    remind(rule('0 9 * * 2'));
    look(at(1, 5, 9));
    vi.stubEnv('TZ', 'America/New_York');
    look(at(1, 5, 10));
    vi.unstubAllEnvs();
    expect(told()).toBe(1);
  });

  it('counts each time of a day against the most a day may have', () => {
    const task = { ...pills, sites: 'any', isReminder: false } as const;
    expect(() => assertFits({ ...task, when: rule('*/30 * * * *') })).toThrow('40 times a day');
    expect(() => assertFits({ ...task, when: rule('*/30 9-17 * * *') })).not.toThrow();
  });
});

describe('tasks an earlier Frink saved', () => {
  let host: TestHost;
  beforeEach(() => {
    host = new TestHost();
    host.now = at(1, 4);
  });
  afterEach(async () => {
    await stopBot();
    resetBotScopesForTests();
  });

  it('come at the times they had, and one that cannot be read stays as it is', async () => {
    const weeks = { every: 2, from: '2027-01-08' };
    const saved = [
      { kind: 'daily', time: '08:05' },
      { kind: 'weekdays', time: '09:00' },
      { kind: 'weekly', days: ['mon', 'sun'], time: '19:30' },
      { kind: 'weekly', days: ['fri'], time: '17:00', weeks },
      { kind: 'monthly', day: 31, time: '00:00' },
      { kind: 'monthly', day: 12, time: '09:00', months: [3, 6] },
      { kind: 'every', minutes: 45 },
      { kind: 'weekly', time: '09:00' },
    ];
    const since = host.now - DAY_MS;
    const task = { name: 'Old', instructions: 'Old.', sites: [], appIds: [], isReminder: true };
    const rows = saved.map((when, i) => ({ ...task, id: `${i}`, when, since, lastRunAt: null }));
    setPreference(host.db, 'bot.routines', rows);
    await startBot();
    expect(readRoutines(host.db).map(({ when }) => when)).toEqual([
      rule('5 8 * * *'),
      rule('0 9 * * 1-5'),
      rule('30 19 * * 1,0'),
      rule('0 17 * * 5', { step: { count: 2, unit: 'weeks' }, from: '2027-01-08' }),
      rule('0 0 31 * *'),
      rule('0 9 12 3,6 *'),
      saved[6],
      saved[7],
    ]);
    expect(comingUp().find(({ id }) => id === '7')).toMatchObject({
      whenSays: 'Needs a newer Frink',
    });
  });
});
