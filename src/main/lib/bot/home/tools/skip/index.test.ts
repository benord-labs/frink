import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getPreference, setPreference } from '../../../../db/repos/composer-settings';
import type { BotRoutineInput, BotRoutineWhen } from '../../../../../../shared/types/bot';
import { setPaused, startBot, stopBot } from '../../..';
import { botHost } from '../../../host';
import { checkRoutines, comingUp, saveRoutine } from '../../../routines';
import { startJobs } from '../../../runner';
import { resetBotScopesForTests } from '../../../scope';
import { jobsIn, readRoutines, shownJobs } from '../../../store';
import { finishes, TestHost } from '../../../test-host';
import { callHomeTool } from '..';

let host: TestHost;
// The test day is Wednesday 10 June 2026.
const at = (day: number, hour: number) => new Date(2026, 5, day, hour).getTime();

beforeEach(async () => {
  host = new TestHost();
  host.agent = finishes;
  host.now = at(10, 8);
  await startBot();
});
afterEach(async () => {
  await stopBot();
  resetBotScopesForTests();
  vi.unstubAllEnvs();
});

const LATE = 'Sorry, this is late: Water the plants.';
const plants: Omit<BotRoutineInput, 'when'> = {
  name: 'Plants',
  instructions: 'Water the plants.',
  sites: [],
  appIds: [],
  isReminder: true,
};
const remind = (when: BotRoutineWhen, id?: string) => saveRoutine({ ...plants, when, id });
const daily = { kind: 'daily', time: '09:00' } as const;
const told = () => shownJobs(host.db).map(({ summary }) => summary);
const look = (time: number) => {
  host.now = time;
  checkRoutines();
};
const days = async (id: string, first: number, last: number, back = false) => {
  const args = { id, first: `2026-06-${first}`, last: `2026-06-${last}`, back };
  return JSON.stringify(await callHomeTool({ name: 'skip', arguments: args }));
};

it('comes once it is a one-off, also on a day that was left out before', async () => {
  const id = remind(daily);
  await days(id, 11, 11);
  remind({ kind: 'once', at: at(11, 17) }, id);
  look(at(11, 17));
  expect(told()).toEqual(['Water the plants.']);
  expect(comingUp()).toEqual([]);
});

it.each(['Europe/London', 'America/New_York', 'Asia/Tokyo'])(
  'keeps the days that were saved as moments in London, first read in %s',
  async (zone) => {
    vi.stubEnv('TZ', 'Europe/London');
    remind(daily);
    await stopBot();
    const moments = [
      { from: at(11, 0), until: at(12, 0) },
      { from: at(13, 0), until: new Date(9999, 11, 32).getTime() },
    ];
    const [saved] = readRoutines(host.db);
    const off = { ...saved, id: 'off', enabled: false };
    setPreference(host.db, 'bot.routines', [{ ...saved, skips: moments }, off]);
    vi.stubEnv('TZ', zone);
    await startBot();
    vi.stubEnv('TZ', 'Europe/London');
    expect(getPreference(host.db, 'bot.routines')).toMatchObject([
      {
        skips: [
          { from: '2026-06-11', until: '2026-06-12' },
          { from: '2026-06-13', until: '9999-12-31' },
        ],
      },
      { id: 'off', enabled: false },
    ]);
    look(at(11, 9));
    expect(told()).toEqual([]);
    look(at(12, 9));
    expect(told()).toEqual(['Water the plants.']);
  },
);

it('is not told as left out when it is far off, or starts on news', async () => {
  const id = remind(daily);
  await days(id, 12, 13);
  remind({ kind: 'event', appId: 'x', event: 'bought', words: 'Bought' }, id);
  const said = JSON.stringify(await callHomeTool({ name: 'tasks', arguments: {} }));
  expect(said).not.toMatch('12 Jun');
  remind({ kind: 'once', at: new Date(2037, 5, 10, 9).getTime() }, id);
  expect(comingUp()).toMatchObject([{ nextAt: new Date(2037, 5, 10, 9).getTime() }]);
});

it('still leaves those days out once it repeats again after a one-off', async () => {
  const id = remind(daily);
  await days(id, 12, 13);
  remind({ kind: 'once', at: at(10, 17) }, id);
  expect(JSON.stringify(await callHomeTool({ name: 'tasks', arguments: {} }))).not.toMatch(
    '12 Jun',
  );
  remind(daily, id);
  look(at(11, 9));
  look(at(12, 9));
  look(at(13, 9));
  expect(told()).toEqual(['Water the plants.']);
  look(at(14, 9));
  expect(told()).toHaveLength(2);
});

it('makes up for a time that was missed, though a later day is left out', async () => {
  const id = remind({ kind: 'weekly', days: ['thu', 'fri'], time: '09:00' });
  await days(id, 12, 12);
  look(at(12, 10));
  look(at(12, 11));
  expect(told()).toEqual([LATE]);
});

it('leaves last night’s run waiting when today is left out after midnight', async () => {
  host.isAwake = false;
  const late = { kind: 'daily', time: '23:00' } as const;
  const id = saveRoutine({ ...plants, isReminder: false, sites: 'any', when: late });
  look(at(10, 23));
  host.now = at(11, 0);
  await days(id, 11, 11);
  expect(jobsIn(host.db, ['queued'])).toHaveLength(1);
  await days(id, 10, 11);
  expect(jobsIn(host.db, ['queued'])).toEqual([]);
});

describe('days that are back', () => {
  it('do not bring a time that passed while it was left out', async () => {
    const id = remind({ kind: 'weekly', days: ['thu'], time: '09:00' });
    await days(id, 11, 14);
    look(at(11, 9));
    look(at(13, 12));
    await days(id, 11, 14, true);
    look(at(13, 13));
    expect(told()).toEqual([]);
    look(at(18, 9));
    expect(told()).toEqual(['Water the plants.']);
  });

  it('do not start the work of this morning in the afternoon', async () => {
    const id = saveRoutine({ ...plants, isReminder: false, sites: 'any', when: daily });
    await days(id, 10, 14);
    look(at(10, 15));
    expect(await days(id, 10, 14, true)).toMatch(/Left out now: nothing\. Next: Thu, 11 Jun/);
    look(at(10, 16));
    expect(jobsIn(host.db, ['queued', 'running', 'done'])).toEqual([]);
  });

  it('bring a run that was still waiting for its turn', async () => {
    host.isAwake = false;
    const id = saveRoutine({ ...plants, isReminder: false, sites: 'any', when: daily });
    look(at(10, 9));
    host.now = at(10, 9) + 60_000;
    await days(id, 10, 10);
    expect(jobsIn(host.db, ['queued'])).toEqual([]);
    host.isAwake = true;
    expect(await days(id, 10, 10, true)).toMatch('waits for its turn again');
    await expect.poll(() => jobsIn(host.db, ['done'])).toHaveLength(1);
    look(at(10, 11));
    expect(shownJobs(host.db)).toHaveLength(1);
  });

  it.each([
    [true, 'done'],
    [false, 'cancelled'],
  ])('are taken back while its run still gets ready (back: %s)', async (isBack, end) => {
    let ready: () => void = () => undefined;
    botHost.readOnlyTools = () => new Promise((resolve) => (ready = () => resolve([])));
    host.addApp('auto');
    const work = { ...plants, isReminder: false, sites: 'any' as const, when: daily };
    const id = saveRoutine({ ...work, appIds: ['stockroom'] });
    look(at(10, 9));
    await days(id, 10, 10);
    if (isBack) await days(id, 10, 10, true);
    botHost.readOnlyTools = async () => [];
    ready();
    await expect.poll(() => shownJobs(host.db).map(({ state }) => state)).toEqual([end]);
    expect(host.sent).toHaveLength(isBack ? 1 : 0);
  });
});

describe('what is left out of today', () => {
  const work = (when: BotRoutineWhen) =>
    saveRoutine({ ...plants, isReminder: false, sites: 'any', when });
  const runs = () => jobsIn(host.db, ['queued', 'running', 'done']).length;

  it.each([true, false])(
    'brings no older one that it replaced (reminder: %s)',
    async (isReminder) => {
      const when: BotRoutineWhen = { kind: 'weekly', days: ['thu', 'fri'], time: '09:00' };
      const id = isReminder ? remind(when) : work(when);
      await stopBot();
      host.now = at(12, 10);
      await startBot();
      await expect.poll(() => jobsIn(host.db, ['done'])).toHaveLength(1);
      await days(id, 12, 12);
      look(at(12, 11));
      expect(runs()).toBe(1);
      await days(id, 12, 12, true);
      look(at(12, 12));
      expect(runs()).toBe(1);
    },
  );

  it('is back as it was for one that had yet to start', async () => {
    const id = work(daily);
    setPaused(true);
    look(at(10, 9));
    await days(id, 10, 10);
    await days(id, 10, 10);
    expect(await days(id, 10, 10, true)).toMatch('waits for its turn again');
    host.now = at(10, 10);
    setPaused(false);
    await expect.poll(() => jobsIn(host.db, ['done'])).toHaveLength(1);
  });

  it('is back after a flight, and what ran does not run again there', async () => {
    vi.stubEnv('TZ', 'Europe/London');
    host.now = Date.parse('2026-06-10T07:00Z');
    host.isAwake = false;
    const id = work(daily);
    look(Date.parse('2026-06-10T08:00Z'));
    await days(id, 10, 10);
    vi.stubEnv('TZ', 'Europe/Paris');
    expect(await days(id, 10, 10, true)).toMatch('waits for its turn again');
    host.isAwake = true;
    startJobs();
    await expect.poll(() => jobsIn(host.db, ['done'])).toHaveLength(1);
    look(Date.parse('2026-06-10T10:00Z'));
    expect(runs()).toBe(1);
  });

  it('takes the older run with it that stood in for it, and gives it back', async () => {
    host.isAwake = false;
    const id = work(daily);
    look(at(10, 9));
    look(at(11, 9));
    await days(id, 11, 11);
    expect(runs()).toBe(0);
    look(at(11, 20));
    expect(await days(id, 11, 11, true)).toMatch('waits for its turn again');
    host.isAwake = true;
    startJobs();
    await expect.poll(() => jobsIn(host.db, ['done'])).toHaveLength(1);
  });

  it('comes once for two days that are both back, as only one run ever waits', async () => {
    host.isAwake = false;
    const id = work({ kind: 'weekly', days: ['thu', 'fri'], time: '09:00' });
    look(at(11, 9));
    await days(id, 11, 11);
    look(at(12, 9));
    await days(id, 12, 12);
    expect(runs()).toBe(0);
    expect(await days(id, 11, 12, true)).toMatch('waits for its turn again');
    expect(runs()).toBe(1);
  });

  it.each([true, false])(
    'brings no run with the words from before a change (left out: %s)',
    async (isOut) => {
      host.isAwake = false;
      const id = work(daily);
      look(at(10, 9));
      if (isOut) await days(id, 10, 10);
      const changed = { ...plants, instructions: 'Water the roses.', isReminder: false };
      saveRoutine({ ...changed, sites: 'any', when: daily, id });
      expect(await days(id, 10, 10, true)).not.toMatch('waits for its turn again');
      expect(runs()).toBe(0);
    },
  );

  it('takes no month that is none', async () => {
    const id = remind(daily);
    for (const first of ['2026-00-10', '2026-13-10']) {
      const said = await callHomeTool({
        name: 'skip',
        arguments: { id, first, last: '2027-02-01' },
      });
      expect(JSON.stringify(said)).toMatch(`There is no ${first}`);
    }
  });

  it('does not lose one that was missed two days before, for one set by minutes', async () => {
    const id = remind({ kind: 'every', minutes: 2880 });
    await days(id, 14, 14);
    look(at(14, 9));
    expect(told()).toEqual([LATE]);
  });

  it('stays undone when it came on a day that was left out, also with an older one missed', async () => {
    const id = remind({ kind: 'weekly', days: ['tue', 'wed'], time: '09:00' });
    await days(id, 11, 16);
    look(at(17, 8));
    await days(id, 16, 16, true);
    look(at(17, 8));
    expect(told()).toEqual([]);
  });

  it('may last for good, and is among the tasks', async () => {
    const id = remind(daily);
    await callHomeTool({
      name: 'skip',
      arguments: { id, first: '2026-06-10', last: '9999-12-31' },
    });
    look(at(10, 9));
    expect(told()).toEqual([]);
    const said = JSON.stringify(await callHomeTool({ name: 'tasks', arguments: {} }));
    expect(said).toMatch('Wed, 10 Jun 2026, 00:00 until the owner wants it back');
    expect(said).toMatch('It is left out until the owner wants it back.');
    expect(comingUp()).toMatchObject([
      { whenSays: 'Left out until you want it back', nextAt: null },
    ]);
  });

  it('names the time of one that is far off, but not left out for good', async () => {
    remind({
      kind: 'weekly',
      days: ['fri'],
      time: '09:00',
      weeks: { every: 2, from: '2040-01-06' },
    });
    const id = remind(daily);
    // Back on the last day that is not for good yet, at a time of day past that line.
    host.now = at(10, 8);
    await callHomeTool({
      name: 'skip',
      arguments: { id, first: '2026-06-10', last: '2036-06-06' },
    });
    expect(comingUp().map(({ nextAt }) => nextAt)).toEqual([
      new Date(2036, 5, 7, 9).getTime(),
      new Date(2040, 0, 6, 9).getTime(),
    ]);
  });
});
