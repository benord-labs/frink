import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetAppRunnerForTests } from '../../apps/runner';
import { botRouter } from '../../trpc/routers/bot';
import { startBot, stopBot } from '..';
import { requestJob } from '../requests';
import { checkRoutines, comingUp, saveRoutine } from '../routines';
import { BOT_TIMING } from '../runner';
import { resetBotScopesForTests } from '../scope';
import * as store from '../store';
import { finishes, SHOP, TestHost } from '../test-host';

const caller = botRouter.createCaller({ getWindow: () => null });
const DEFAULT_TIMING = { ...BOT_TIMING };
const HOUR_MS = 3_600_000;
const WORDS = 'The offer on the lamp ends at 18:00.';

let host: TestHost;
/** What the tool said to each call, in order. */
let said: string[];

beforeEach(async () => {
  host = new TestHost();
  said = [];
  Object.assign(BOT_TIMING, DEFAULT_TIMING, { pollMs: 1 });
  await startBot();
  host.addApp('auto');
});

afterEach(async () => {
  await stopBot();
  resetAppRunnerForTests();
  resetBotScopesForTests();
});

const isOver = () => vi.waitFor(() => expect(store.jobsIn(host.db, store.OPEN_STATES)).toEqual([]));

/** The agent sets these reminders in the middle of its job, and then ends it. */
function sets(...reminders: Array<{ words?: string; at: string }>): void {
  host.agent = async (turn) => {
    for (const { words = WORDS, at } of reminders) {
      const { content } = await turn.call('bot_remind', { words, at });
      said.push(content.map(({ text }) => text).join('\n'));
    }
    return finishes(turn);
  };
}

/** One job of the app runs from start to end. */
async function runJob(key = 'phone-1'): Promise<void> {
  const [title, instructions] = ['Post the lamp', 'Post it for 120 pounds.'];
  await requestJob('stockroom', { key, title, instructions, tools: [], sites: [SHOP], files: [] });
  await isOver();
}

/** The clock is set to this time of the test day, or of a day after it. */
function goTo(hour: number, days = 0): void {
  host.now = new Date(2026, 5, 10 + days, hour, 0).getTime();
  checkRoutines();
}

const LATE = 'Pip: Sorry, this is late: ';

describe('a reminder a job sets', () => {
  it('comes once at its time, without an agent, and the job goes on', async () => {
    sets({ at: '2026-06-10T17:00' });
    await runJob();
    expect(host.sent[0].text).toMatch('It is Wed, 10 Jun 2026, 12:00.');
    expect(said).toEqual([expect.stringMatching(/^Set\. .*17:00/)]);
    expect(store.shownJobs(host.db)).toMatchObject([{ state: 'done', title: 'Post the lamp' }]);
    expect(comingUp()).toMatchObject([{ title: WORDS, isReminder: true, sites: [], appIds: [] }]);
    goTo(16);
    expect(host.notified).toEqual([]);
    goTo(17);
    goTo(18);
    expect(host.notified).toEqual([`Pip: ${WORDS}`]);
    expect(host.sent).toHaveLength(1);
    expect(comingUp()).toEqual([]);
  });

  it('is kept while Frink is closed, and comes late rather than never', async () => {
    sets({ at: '2026-06-10T17:00' });
    await runJob();
    await stopBot();
    host.now = new Date(2026, 5, 12, 9, 0).getTime();
    await startBot();
    expect(host.notified).toEqual([LATE + WORDS]);
  });

  it('is refused at a time that has passed or is none, and in the night', async () => {
    sets(
      { at: '2026-06-10T11:00' },
      { at: 'tomorrow' },
      { at: '2026-06-31T12:00' },
      { at: '2026-06-10T23:00' },
    );
    await runJob();
    expect(said).toEqual([
      expect.stringMatching('It is Wed, 10 Jun 2026, 12:00 now'),
      expect.stringMatching('Once is like'),
      expect.stringMatching('There is no 2026-06-31'),
      expect.stringMatching('between 8:00 and 22:00'),
    ]);
    expect(comingUp()).toEqual([]);
  });

  it('is one for a job, and for all runs of a task', async () => {
    sets({ at: '2026-06-10T17:00' }, { words: 'It ends at 19:00.', at: '2026-06-10T18:00' });
    await runJob();
    expect(comingUp()).toMatchObject([{ title: 'It ends at 19:00.' }]);
    const when = { kind: 'every', minutes: 60 } as const;
    const uses = { sites: [SHOP], appIds: [], isReminder: false };
    saveRoutine({ name: 'Look', instructions: 'Look.', when, ...uses });
    sets({ at: '2026-06-10T20:00' });
    for (const hour of [13, 14]) {
      goTo(hour);
      await isOver();
    }
    expect(comingUp().filter(({ isReminder }) => isReminder)).toHaveLength(2);
  });

  it('is refused once ten wait', async () => {
    sets({ at: '2026-06-10T17:00' });
    for (let n = 0; n < 11; n++) await runJob(`phone-${n}`);
    expect(comingUp()).toHaveLength(10);
    expect(said.at(-1)).toMatch('Too many');
  });

  it('waits while two are unseen, and comes once the owner has looked', async () => {
    sets({ at: '2026-06-10T17:00' });
    for (const key of ['one', 'two', 'three']) await runJob(key);
    goTo(17);
    goTo(18);
    expect(host.notified).toHaveLength(2);
    await caller.seen();
    host.now += 60_000;
    checkRoutines();
    expect(host.notified).toHaveLength(3);
    expect(comingUp()).toEqual([]);
  });

  it('waits out the night and a sleep, which one the owner set does not', async () => {
    sets({ at: '2026-06-10T21:00' });
    await runJob();
    const when = { kind: 'once', at: host.now + HOUR_MS } as const;
    const uses = { sites: [], appIds: [], isReminder: true };
    saveRoutine({ name: 'Bank', instructions: 'Call the bank.', when, ...uses });
    await caller.setPaused({ paused: true });
    goTo(21);
    expect(host.notified).toEqual([`${LATE}Call the bank.`]);
    expect(comingUp()).toMatchObject([{ title: WORDS, nextAt: null }]);
    host.now = new Date(2026, 5, 10, 23, 0).getTime();
    await caller.setPaused({ paused: false });
    expect(host.notified).toHaveLength(1);
    goTo(8, 1);
    expect(host.notified.at(-1)).toBe(LATE + WORDS);
  });
});
