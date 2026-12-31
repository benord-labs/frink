import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetAppRunnerForTests } from '../../apps/runner';
import { botRouter } from '../../trpc/routers/bot';
import { startBot, stopBot } from '..';
import { botHost } from '../host';
import { requestJob } from '../requests';
import { checkRoutines, comingUp, saveRoutine } from '../routines';
import { BOT_TIMING, isTold } from '../runner';
import { type Reminder, resetBotScopesForTests } from '../scope';
import * as store from '../store';
import { finishes, SHOP, TestHost } from '../test-host';
import { holdForLimit } from '../limit';
import { alertHeld, remindFromJob } from '.';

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
function sets(...reminders: Array<Partial<Reminder> & { at: string }>): void {
  host.agent = async (turn) => {
    for (const reminder of reminders) {
      const { content } = await turn.call('bot_remind', { words: WORDS, ...reminder });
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

  /** A task of the owner's runs each hour, and its runs set these. */
  async function runTask(...runs: Array<Parameters<typeof sets>>): Promise<void> {
    const when = { kind: 'every', minutes: 60 } as const;
    const uses = { sites: [SHOP], appIds: [], isReminder: false };
    saveRoutine({ name: 'Look', instructions: 'Look.', when, ...uses });
    for (const [index, run] of runs.entries()) {
      sets(...run);
      goTo(13 + index);
      await isOver();
    }
  }
  const waiting = () => comingUp().flatMap((task) => (task.isReminder ? [task.title] : []));
  const at = '2026-06-10T20:00';
  const OTHER = 'The parcel is at the shop until 21:00.';

  it('about something else does not take the place of an earlier one unseen', async () => {
    await runTask([{ at }], [{ words: OTHER, at }], [{ words: OTHER, at, replaces: 0 }]);
    expect(said[1]).toMatch(`Not set yet. You had set these before:\n1. ${WORDS}`);
    expect(said[2]).toMatch('Set.');
    expect(waiting()).toEqual([WORDS, OTHER]);
  });

  it('about the same comes once, also when a later run sees it again or in other words', async () => {
    const later = 'The offer on the lamp now ends at 19:00.';
    await runTask([{ at }], [{ at }], [{ words: later, at, replaces: 1 }]);
    expect(said).toEqual(Array(3).fill(expect.stringMatching(/^Set\./)));
    expect(waiting()).toEqual([later]);
  });

  it('does not come back once the owner dropped it, and others still can', async () => {
    await runTask([{ at }]);
    const [{ id }] = comingUp().filter(({ isReminder }) => isReminder);
    await caller.deleteRoutine({ id });
    const wordings = [{ at }, { words: 'The lamp ends soon.', at }];
    sets(...wordings, { ...wordings[1], replaces: 1 }, { words: OTHER, at, replaces: 0 });
    goTo(14);
    await isOver();
    expect(said.slice(1)).toEqual([
      expect.stringMatching('dropped this lately'),
      expect.stringMatching('the owner dropped this one'),
      expect.stringMatching('dropped this lately'),
      expect.stringMatching(/^Set\./),
    ]);
    expect(waiting()).toEqual([OTHER]);
  });

  it('that the task asked for comes at its time, at night and with others unseen', async () => {
    sets({ at: '2026-06-10T17:00' });
    for (const key of ['one', 'two']) await runJob(key);
    goTo(17);
    expect(host.notified).toHaveLength(2);
    const when = { kind: 'once', at: host.now } as const;
    const uses = { sites: [SHOP], appIds: [], isReminder: false };
    saveRoutine({ name: 'Lamp', instructions: 'Remind me before it ends.', when, ...uses });
    sets({ at: '2026-06-10T23:30', asked: true });
    checkRoutines();
    await isOver();
    expect(comingUp()).toMatchObject([{ title: WORDS, isOwn: false }]);
    await caller.setPaused({ paused: true });
    host.now = new Date(2026, 5, 10, 23, 30).getTime();
    checkRoutines();
    // After the two unseen ones and what the task found.
    expect(host.notified).toHaveLength(4);
    expect(host.notified[3]).toBe(`Pip: ${WORDS}`);
  });

  it('is no asked one for an app, whose words are from strangers', async () => {
    sets({ at: '2026-06-10T23:30', asked: true });
    await runJob();
    expect(said).toEqual([expect.stringMatching('between 8:00 and 22:00')]);
  });

  it('stays one that was asked for, whoever sets it again', async () => {
    const due = '2026-06-10T21:00';
    await runTask([{ at: due, asked: true }], [{ at: due }]);
    await caller.setPaused({ paused: true });
    const before = host.notified.length;
    goTo(21);
    expect(host.notified.slice(before)).toEqual([`Pip: ${WORDS}`]);
  });

  it('that a task on news asked for is held behind nothing, but not set for the night', () => {
    const { db } = host;
    const input = {
      sourceKind: 'routine',
      sourceId: 'buyers',
      key: store.newsRunKey('1'),
    } as const;
    const job = store.insertJob(db, {
      ...input,
      state: 'queued',
      createdAt: host.now,
      sourceName: 'Pip',
      title: 'Buyers',
      instructions: 'Remind me the evening before we meet.',
      data: null,
      apps: [],
      sites: [],
      files: [],
    });
    const asks = { words: 'Meet Sam tomorrow.', asked: true };
    expect(() => remindFromJob(job, { ...asks, at: '2026-06-11T03:00' })).toThrow('8:00 and 22:00');
    remindFromJob(job, { ...asks, at: '2026-06-11T18:00' });
    expect(comingUp()).toMatchObject([{ title: asks.words, isOwn: false }]);
  });

  it('says what it took the place of when the same words had another time', async () => {
    const later = '2026-06-20T20:00';
    await runTask([{ at }], [{ at }], [{ at: later, replaces: 0 }]);
    expect(said[1]).not.toMatch('took the place');
    expect(said[2]).toMatch('It took the place of the same one on Wed, 10 Jun 2026, 20:00.');
  });

  it('is refused once ten wait, but one that was asked for still finds room', async () => {
    sets({ at: '2026-06-10T17:00' });
    for (let n = 0; n < 11; n++) await runJob(`phone-${n}`);
    expect(comingUp()).toHaveLength(10);
    expect(said.at(-1)).toMatch('Too many');
    await runTask([{ at, asked: true }]);
    expect(said.at(-1)).toMatch(/^Set\./);
  });

  it('finds no room once ten that were asked for wait, also as one the bot had set itself', async () => {
    const ten = Array.from({ length: 10 }, (_, n) => ({
      at,
      words: `Task ${n}`,
      asked: true,
      replaces: 0,
    }));
    await runTask(
      [...ten, { at, replaces: 0 }],
      [
        { at, asked: true },
        { ...ten[0]!, at: '2026-06-10T21:00' },
      ],
    );
    expect(said.at(-2)).toMatch('Too many');
    expect(said.at(-1)).toMatch(/^Set\./);
  });

  it('does not come twice when a later run sees the same, unless it is about something else', async () => {
    const [soon, next] = ['2026-06-10T13:30', '2026-06-17T13:30'];
    const again = [{ at }, { words: 'The lamp ends at 18:00.', at, replaces: 1 }];
    await runTask([{ at: soon }], [...again, { at: next, replaces: 0 }]);
    expect(said.slice(1)).toEqual([
      expect.stringContaining(`1. ${WORDS} (the owner was told this on Wed, 10 Jun 2026, 14:00)`),
      expect.stringMatching('heard this already'),
      expect.stringMatching(/^Set\./),
    ]);
    expect(waiting()).toEqual([WORDS]);
  });

  it('is not held back by looks that wait for an app that is not running', async () => {
    sets({ at: '2026-06-10T17:00' });
    await runJob();
    botHost.isAppRunning = () => false;
    const when = { kind: 'once', at: host.now } as const;
    const uses = { sites: [], appIds: ['stockroom'], isReminder: false };
    for (const name of ['one', 'two']) {
      const look = { ...uses, id: `look:${name}`, name, instructions: 'Look again.', when };
      saveRoutine(look, { own: { look: 1 }, note: null });
    }
    goTo(16);
    expect(store.jobsIn(host.db, ['queued'])).toHaveLength(2);
    goTo(17);
    expect(host.notified).toEqual([`Pip: ${WORDS}`]);
  });

  it('is not held back by looks that wait for the usage limit', async () => {
    sets({ at: '2026-06-10T17:00' });
    await runJob();
    holdForLimit(host.now + 48 * 3_600_000);
    const before = host.notified.length;
    const when = { kind: 'once', at: host.now } as const;
    for (const name of ['one', 'two']) {
      const look = {
        sites: [],
        appIds: [],
        isReminder: false,
        id: `look:${name}`,
        name,
        instructions: 'Look again.',
        when,
      };
      saveRoutine(look, { own: { look: 1 }, note: null });
    }
    goTo(16);
    expect(store.jobsIn(host.db, ['queued'])).toHaveLength(2);
    goTo(17);
    expect(host.notified.slice(before)).toEqual([`Pip: ${WORDS}`]);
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

describe('someone who waits for the owner, met beside a job', () => {
  const DANA = 'Dana asked at 11:55 when they can pick up the desk.';
  const args = { ok: true, summary: 'No new replies.', nothingNew: true, alsoSaw: DANA };

  const meets = (): void => {
    host.agent = async (turn) => void (await turn.call('bot_finish', args));
  };
  const inChat = () => store.shownJobs(host.db).map(({ summary }) => summary);

  it('is told at once with an alert, though the job itself found nothing new', async () => {
    meets();
    await runJob();
    expect(host.notified).toEqual([`Pip: ${DANA}`]);
    expect(inChat()).toEqual([DANA]);
  });

  it('is told to the next job of the same app, so that it is not said again, and to no other', async () => {
    meets();
    await runJob('one');
    await runJob('two');
    expect(host.sent[0].text).not.toMatch(DANA);
    expect(host.sent[1].text).toMatch(DANA);
    const when = { kind: 'once', at: host.now + HOUR_MS } as const;
    const uses = { sites: [SHOP], appIds: [], isReminder: false };
    saveRoutine({ name: 'Look', instructions: 'Look at the prices.', when, ...uses });
    goTo(13);
    await isOver();
    expect(host.sent[2].text).toMatch('Look at the prices.');
    expect(host.sent[2].text).not.toMatch(DANA);
    // On Monday what was said on Friday is still no news. After a week they may have forgotten.
    host.now += 72 * HOUR_MS;
    await runJob('three');
    expect(host.sent[3].text).toMatch(DANA);
    host.now += 8 * 24 * HOUR_MS;
    await runJob('four');
    expect(host.sent[4].text).not.toMatch(DANA);
  });

  it('is told to the look a task set for itself too, so that it is not said again', async () => {
    meets();
    const uses = { name: 'Shop', sites: [SHOP], appIds: [], isReminder: false };
    const at = (hours: number) => ({ kind: 'once', at: host.now + hours * HOUR_MS }) as const;
    saveRoutine({ ...uses, instructions: 'Read the replies.', when: at(1) });
    const id = `look:${comingUp()[0].id}`;
    const look = { ...uses, id, instructions: 'Read them again.', when: at(2) };
    saveRoutine(look, { own: { look: 1 }, note: null });
    goTo(13);
    await isOver();
    goTo(14);
    await isOver();
    expect(host.sent[0].text).not.toMatch(DANA);
    expect(host.sent[1].text).toMatch('Read them again.');
    expect(host.sent[1].text).toMatch(DANA);
  });

  it('alerts no more than twice until the owner has looked, but stands in the chat each time', async () => {
    meets();
    for (const key of ['one', 'two', 'three']) await runJob(key);
    expect(host.notified).toHaveLength(2);
    expect(inChat()).toEqual([DANA, DANA, DANA]);
    expect(store.shownJobs(host.db).filter(isTold)).toHaveLength(2);
    host.now += HOUR_MS;
    await caller.seen();
    alertHeld();
    expect(host.notified).toHaveLength(2);
  });

  it('that comes at night alerts in the morning, once, unless the owner saw it before', async () => {
    meets();
    const night = (days: number) => new Date(2026, 5, 10 + days, 23, 0).getTime();
    const morning = (days: number): void => {
      host.now = new Date(2026, 5, 11 + days, 8, 0).getTime();
      alertHeld();
      alertHeld();
    };
    host.now = night(0);
    await runJob('one');
    expect(host.notified).toEqual([]);
    expect(inChat()).toEqual([DANA]);
    morning(0);
    expect(host.notified).toEqual([`Pip: ${DANA}`]);
    expect(store.shownJobs(host.db).filter(isTold)).toHaveLength(1);
    host.now = night(1);
    await runJob('two');
    host.now += HOUR_MS;
    await caller.seen();
    morning(1);
    expect(host.notified).toHaveLength(1);
  });

  it('still stands in the chat when its alert comes after a busy night', async () => {
    meets();
    host.now = new Date(2026, 5, 10, 23, 0).getTime();
    await runJob('one');
    host.agent = finishes;
    for (let each = 0; each < 50; each++) await runJob(`later-${each}`);
    expect(inChat()).not.toContain(DANA);
    host.now = new Date(2026, 5, 11, 8, 0).getTime();
    alertHeld();
    expect(host.notified.at(-1)).toBe(`Pip: ${DANA}`);
    expect(inChat()[0]).toBe(DANA);
  });

  it('is not taken from a job that may open any site, where a page could claim it', async () => {
    meets();
    const when = { kind: 'once', at: host.now + HOUR_MS } as const;
    const uses = { sites: 'any' as const, appIds: [], isReminder: false };
    saveRoutine({ name: 'Look', instructions: 'Look it up.', when, ...uses });
    goTo(13);
    await isOver();
    expect(host.sent).toHaveLength(1);
    expect(host.notified).toEqual([]);
    expect(inChat()).toEqual([]);
  });
});
