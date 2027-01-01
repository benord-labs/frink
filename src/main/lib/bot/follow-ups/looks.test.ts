import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BotSites } from '../../../../shared/types/bot';
import { resetAppRunnerForTests } from '../../apps/runner';
import { botRouter } from '../../trpc/routers/bot';
import { startBot, stopBot } from '..';
import { botToolList } from '../tools';
import { requestJob } from '../requests';
import { checkRoutines, comingUp, saveRoutine } from '../routines';
import { BOT_TIMING, startJobs } from '../runner';
import { botScope, resetBotScopesForTests } from '../scope';
import * as store from '../store';
import { type AgentTurn, finishes, SHOP, TestHost } from '../test-host';
import { alertHeld, allowLooks } from '.';

const caller = botRouter.createCaller({ getWindow: () => null });
const DEFAULT_TIMING = { ...BOT_TIMING };
const HOUR_MS = 3_600_000;
const WHAT = 'See whether the parcel came.';

let host: TestHost;
/** What a tool said to each call, in order. */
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

async function call(turn: AgentTurn, ...args: Parameters<AgentTurn['call']>) {
  const { content } = await turn.call(...args);
  said.push(content.map(({ text }) => text).join('\n'));
}

const quiet = { ok: true, summary: 'Nothing yet.', nothingNew: true };
const localHour = (at: number): string => {
  const date = new Date(at - new Date(at).getTimezoneOffset() * 60_000);
  return date.toISOString().slice(0, 16);
};

/** Each job sets a look an hour on, if it may, and ends with nothing to tell. */
const looksOn = async (turn: AgentTurn) => {
  const at = localHour(host.now + HOUR_MS);
  await call(turn, 'bot_look_again', { what: WHAT, saw: 'It is on its way.', at });
  return turn.call('bot_finish', quiet);
};

type Uses = { sites?: BotSites; appIds?: string[]; name?: string };

/** The owner's own task runs once, now. */
async function runTask({ sites = [SHOP], appIds = [], name = 'Parcel' }: Uses = {}): Promise<void> {
  const when = { kind: 'once', at: host.now } as const;
  saveRoutine({ name, instructions: 'Follow it.', when, sites, appIds, isReminder: false });
  checkRoutines();
  await isOver();
}

async function goOn(ms = HOUR_MS): Promise<void> {
  host.now += ms;
  checkRoutines();
  await isOver();
}

const toolNames = ({ subChatId }: AgentTurn) => botToolList(subChatId, []).map(({ name }) => name);

describe('a look the bot sets for itself', () => {
  it('runs once at its time with what it saw, and nothing new is not told', async () => {
    host.agent = looksOn;
    await runTask();
    expect(comingUp()).toMatchObject([
      { title: 'Parcel', instructions: WHAT, sites: [SHOP], isOwn: true, isReminder: false },
    ]);
    host.agent = (turn) => turn.call('bot_finish', quiet);
    await goOn(HOUR_MS / 2);
    expect(host.sent).toHaveLength(1);
    await goOn(HOUR_MS / 2);
    await goOn();
    expect(host.sent).toHaveLength(2);
    expect(host.sent[1].text).toMatch('It is on its way.');
    expect(host.notified).toEqual([]);
    expect(comingUp()).toEqual([]);
  });

  it('tells the owner what came of it', async () => {
    host.agent = looksOn;
    await runTask();
    host.agent = (turn) => turn.call('bot_finish', { ok: true, summary: 'Your parcel came.' });
    await goOn();
    expect(host.notified).toEqual(['Pip: Your parcel came.']);
  });

  it('only reads, also where the task before it could act', async () => {
    host.agent = looksOn;
    await runTask({ appIds: ['stockroom'] });
    host.agent = async (turn) => {
      expect(botScope(turn.subChatId)).toMatchObject({
        sites: new Set([SHOP]),
        apps: [{ appId: 'stockroom', tools: ['get_phone'] }],
        isSignedOut: false,
      });
      expect(toolNames(turn)).not.toContain('bot_ask');
      await call(turn, 'browser_act', { action: 'click', ref: 'e1' });
      await call(turn, 'bot_ask', { question: 'Shall I?', kind: 'question' });
      return turn.call('bot_finish', quiet);
    };
    await goOn();
    expect(said.slice(1)).toEqual([
      expect.stringMatching('may only read'),
      expect.stringMatching('do not ask'),
    ]);
  });

  it('is signed in nowhere when it may go to any site', async () => {
    host.agent = looksOn;
    await runTask({ sites: 'any' });
    await goOn();
    expect(host.sent.map(({ chatId }) => store.isSignedOutChat(host.db, chatId))).toEqual([
      false,
      true,
    ]);
  });

  it('comes at most three times in a row', async () => {
    host.agent = looksOn;
    await runTask();
    for (let n = 0; n < 5; n++) await goOn();
    expect(host.sent).toHaveLength(4);
    expect(host.sent[2].text).toMatch('use bot_look_again');
    expect(host.sent[3].text).toMatch('This was the last look');
    expect(said.at(-1)).toMatch('This job can set none');
  });

  it('comes at most six times a day, also after a restart, and the rest wait for the next', async () => {
    host.agent = looksOn;
    for (let n = 0; n < 8; n++) await runTask({ name: `Parcel ${n}` });
    host.agent = (turn) => turn.call('bot_finish', quiet);
    // Two at a time, as each may have something to tell.
    for (let n = 0; n < 4; n++) await goOn();
    expect(host.sent).toHaveLength(8 + 6);
    await stopBot();
    await startBot();
    await goOn();
    expect(host.sent).toHaveLength(8 + 6);
    host.now = new Date(2026, 5, 11, 9, 0).getTime();
    checkRoutines();
    await isOver();
    expect(host.sent).toHaveLength(8 + 8);
  });

  it('that fails or was missed is not told, and one missed is made up for', async () => {
    host.agent = looksOn;
    await runTask();
    await stopBot();
    host.now = new Date(2026, 5, 13, 9, 0).getTime();
    host.agent = async () => undefined;
    await startBot();
    await isOver();
    expect(host.sent).toHaveLength(2);
    expect(store.shownJobs(host.db)).toMatchObject([{ state: 'failed', title: 'Parcel' }]);
    expect(store.jobsForBrief(host.db, 0)).toEqual([]);
    expect(host.notified).toEqual([]);
  });

  it('waits while the bot sleeps and at night', async () => {
    host.agent = looksOn;
    await runTask();
    host.agent = finishes;
    await caller.setPaused({ paused: true });
    await goOn();
    host.now = new Date(2026, 5, 10, 23, 0).getTime();
    await caller.setPaused({ paused: false });
    expect(host.sent).toHaveLength(1);
    host.now = new Date(2026, 5, 11, 8, 0).getTime();
    checkRoutines();
    await isOver();
    expect(host.sent).toHaveLength(2);
  });

  /** A look starts in the evening and ends in the night with something to tell. */
  async function endsAtNight(): Promise<void> {
    host.now = new Date(2026, 5, 10, 20, 55).getTime();
    host.agent = looksOn;
    await runTask();
    host.agent = (turn) => {
      host.now = new Date(2026, 5, 10, 22, 8).getTime();
      return turn.call('bot_finish', { ok: true, summary: 'Your parcel came.' });
    };
    await goOn();
  }

  it('that ends at night is in the chat at once, and alerts in the morning', async () => {
    await endsAtNight();
    expect(store.shownJobs(host.db)).toMatchObject([{ summary: 'Your parcel came.' }]);
    expect(host.notified).toEqual([]);
    host.now = new Date(2026, 5, 11, 8, 0).getTime();
    alertHeld();
    alertHeld();
    expect(host.notified).toEqual(['Pip: Your parcel came.']);
    // It ran the day before, so it takes none of today's.
    const today = new Date(2026, 5, 11).getTime();
    expect(store.countLooksSince(host.db, today)).toBe(0);
    expect(store.countJobsSince(host.db, today)).toBe(0);
  });

  it('still stands in the chat when its alert comes after a busy night', async () => {
    await endsAtNight();
    host.agent = finishes;
    const [title, instructions] = ['Post the lamp', 'Post it for 120 pounds.'];
    for (let n = 0; n < 50; n++) {
      const uses = { tools: [], sites: [SHOP], files: [] };
      await requestJob('stockroom', { key: `lamp-${n}`, title, instructions, ...uses });
      await isOver();
    }
    host.now = new Date(2026, 5, 11, 8, 0).getTime();
    alertHeld();
    expect(host.notified.at(-1)).toBe('Pip: Your parcel came.');
    expect(store.shownJobs(host.db).map(({ summary }) => summary)).toContain('Your parcel came.');
  });

  it('that failed runs at night once the owner tries it again', async () => {
    host.agent = looksOn;
    await runTask();
    host.agent = async () => undefined;
    await goOn();
    const [failed] = store.jobsIn(host.db, ['failed']);
    host.now = new Date(2026, 5, 10, 22, 30).getTime();
    host.agent = finishes;
    await caller.retry({ id: failed!.id });
    await isOver();
    expect(host.sent).toHaveLength(3);
  });

  it('that waited for its turn until the night runs in the morning', async () => {
    host.now = new Date(2026, 5, 10, 20, 50).getTime();
    const letGo = await twoWait();
    host.now = new Date(2026, 5, 10, 23, 30).getTime();
    letGo();
    await vi.waitFor(() => expect(store.jobsIn(host.db, ['running'])).toEqual([]));
    startJobs();
    expect(host.sent).toHaveLength(4);
    host.now = new Date(2026, 5, 11, 8, 0).getTime();
    startJobs();
    await isOver();
    expect(host.sent).toHaveLength(6);
  });

  it('is not for the job of an app, whose words are from strangers', async () => {
    host.agent = async (turn) => {
      expect(toolNames(turn)).not.toContain('bot_look_again');
      await looksOn(turn);
      return finishes(turn);
    };
    const [title, instructions] = ['Post the lamp', 'Post it for 120 pounds.'];
    const uses = { tools: [], sites: [SHOP], files: [] };
    await requestJob('stockroom', { key: 'lamp', title, instructions, ...uses });
    await isOver();
    expect(said).toEqual(['This job can set none.']);
    expect(comingUp()).toEqual([]);
  });

  it('stays away for a week once the owner dropped it, also from a later look or run', async () => {
    host.agent = looksOn;
    const when = { kind: 'every', minutes: 180 } as const;
    const uses = { sites: [SHOP], appIds: [], isReminder: false };
    saveRoutine({ name: 'Parcel', instructions: 'Follow it.', when, ...uses });
    await goOn(3 * HOUR_MS);
    await goOn();
    const own = comingUp().filter(({ isOwn }) => isOwn);
    expect(own).toHaveLength(1);
    await caller.deleteRoutine({ id: own[0].id });
    await goOn(2 * HOUR_MS);
    expect(said.at(-1)).toMatch('The owner dropped this lately');
    expect(comingUp()).toMatchObject([{ isOwn: false }]);
    await goOn(7 * 24 * HOUR_MS);
    expect(comingUp()).toMatchObject([{ isOwn: true }, { isOwn: false }]);
  });

  /** A task that repeats has run once, and set a look. */
  async function repeats(): Promise<string> {
    host.agent = looksOn;
    const when = { kind: 'every', minutes: 180 } as const;
    const uses = { sites: [SHOP], appIds: [], isReminder: false };
    const id = saveRoutine({ name: 'Parcel', instructions: 'Follow it.', when, ...uses });
    await goOn(3 * HOUR_MS);
    expect(comingUp()).toHaveLength(2);
    return id;
  }

  it('is left as the owner made it once they changed it, also when its task runs again', async () => {
    const task = await repeats();
    const own = comingUp().find(({ isOwn }) => isOwn);
    const when = { kind: 'daily', time: '20:00' } as const;
    const uses = { sites: [SHOP], appIds: [], isReminder: false };
    saveRoutine({ id: own?.id, name: 'Mine', instructions: 'My words.', when, ...uses });
    await goOn(3 * HOUR_MS);
    expect(said).toHaveLength(2);
    expect(said[1]).toMatch('it is theirs now');
    const mine = { title: 'Mine', instructions: 'My words.', isOwn: false };
    expect(comingUp()).toContainEqual(expect.objectContaining(mine));
    await caller.deleteRoutine({ id: task });
    expect(comingUp()).toMatchObject([mine]);
  });

  it('goes with its task when the owner drops that', async () => {
    const task = await repeats();
    await caller.deleteRoutine({ id: task });
    expect(comingUp()).toEqual([]);
    await goOn();
    expect(host.sent).toHaveLength(1);
  });

  it('is not set by a run that was not over when the owner dropped its task', async () => {
    host.agent = async (turn) => {
      await caller.deleteRoutine({ id: comingUp()[0].id });
      return looksOn(turn);
    };
    const when = { kind: 'every', minutes: 180 } as const;
    const uses = { sites: [SHOP], appIds: [], isReminder: false };
    saveRoutine({ name: 'Parcel', instructions: 'Follow it.', when, ...uses });
    await goOn(3 * HOUR_MS);
    expect(said).toEqual([expect.stringMatching('dropped this lately')]);
    expect(comingUp()).toEqual([]);
  });

  /** Two looks are due while two jobs of the app keep both places taken; lets those go on. */
  async function twoWait(): Promise<() => void> {
    host.agent = looksOn;
    for (const name of ['One', 'Two']) await runTask({ name });
    let letGo = (): void => undefined;
    const held = new Promise<void>((resolve) => (letGo = resolve));
    host.agent = async (turn) => {
      await held;
      return turn.call('bot_finish', quiet);
    };
    const when = { kind: 'once', at: host.now } as const;
    for (const name of ['Three', 'Four']) {
      const uses = { sites: [SHOP], appIds: [], isReminder: false };
      saveRoutine({ name, instructions: 'Wait.', when, ...uses });
    }
    checkRoutines();
    await vi.waitFor(() => expect(host.sent).toHaveLength(4));
    host.now += HOUR_MS;
    checkRoutines();
    expect(store.jobsIn(host.db, ['queued'])).toHaveLength(2);
    return letGo;
  }

  it('that waits for its turn does not run once the owner turns them off', async () => {
    const letGo = await twoWait();
    allowLooks(false);
    letGo();
    await isOver();
    expect(host.sent).toHaveLength(4);
  });

  it('that waited past midnight counts for the day it runs', async () => {
    const letGo = await twoWait();
    host.now = new Date(2026, 5, 11, 9, 0).getTime();
    const today = new Date(2026, 5, 11).getTime();
    expect(store.countLooksSince(host.db, today)).toBe(2);
    letGo();
    await isOver();
    expect(host.sent).toHaveLength(6);
    expect(store.countLooksSince(host.db, today)).toBe(2);
    expect(store.countLooksSince(host.db, today + 24 * HOUR_MS)).toBe(0);
  });

  it('is dropped once the owner turns them off, and none can be set', async () => {
    host.agent = looksOn;
    await runTask();
    allowLooks(false);
    expect(comingUp()).toEqual([]);
    await runTask();
    expect(said.at(-1)).toBe('This job can set none.');
    expect(comingUp()).toEqual([]);
  });

  it('tells no more than two before the owner looks, also when many are due at once', async () => {
    host.agent = looksOn;
    for (let n = 0; n < 5; n++) await runTask({ name: `Parcel ${n}` });
    host.agent = (turn) => turn.call('bot_finish', { ok: true, summary: 'It came.' });
    await goOn();
    await goOn();
    expect(host.notified).toHaveLength(2);
  });
});

describe('a look set in the chat', () => {
  const look = { title: 'Answer from the shop', what: 'See whether they answered.' };
  const at = '2026-06-10T15:00';

  async function use(name: string, args: Parameters<TestHost['use']>[1]): Promise<string> {
    const { content } = await host.use(name, args);
    return content.map(({ text }) => text).join('\n');
  }

  beforeEach(async () => void (await caller.home()));

  it('takes no yes on any site, or on what the owner wrote of', async () => {
    expect(await use('look_later', { ...look, at })).toMatch('Set.');
    await host.say('I offered them 80 on Shop for the lamp');
    expect(await use('look_later', { ...look, at, sites: [SHOP] })).toMatch('Set.');
    expect(comingUp()).toMatchObject([{ title: look.title, sites: [SHOP], isOwn: true }]);
  });

  it('is refused on a site or an app the owner never named', async () => {
    const uses = { sites: [SHOP], apps: ['Stockroom'] };
    expect(await use('look_later', { ...look, at, ...uses })).toMatch(
      `has not named ${SHOP}, Stockroom`,
    );
    expect(comingUp()).toEqual([]);
  });

  it('is set there after a yes, as it was when they were asked', async () => {
    const uses = { sites: [SHOP], apps: ['Stockroom'] };
    expect(await use('look_later', { ...look, at, ...uses })).toMatch(look.what);
    await host.say('yes');
    const other = { title: 'Other', what: 'Read all their mail.' };
    expect(await use('look_later', { ...other, at, ...uses })).toMatch('Set.');
    expect(comingUp()).toMatchObject([
      { title: look.title, instructions: look.what, sites: [SHOP] },
    ]);
    // One yes is for one look.
    expect(await use('look_later', { ...other, at, ...uses })).toMatch('has not named');
  });

  it('can be dropped in the chat however long its title is', async () => {
    const title = 'Answer from the shop about the lamp '.repeat(3).trim();
    await use('look_later', { ...look, title, at });
    expect(await use('unschedule', { id: comingUp()[0].id })).toBe('Dropped.');
    expect(comingUp()).toEqual([]);
  });

  it('can be dropped and set again upon one message, but not after what the owner dropped', async () => {
    await host.say('Look on Tuesday whether they answered');
    await use('look_later', { ...look, at });
    await use('unschedule', { id: comingUp()[0].id });
    expect(await use('look_later', { ...look, at })).toMatch('Set.');
    await use('unschedule', { id: comingUp()[0].id });
    await host.say('Thanks');
    expect(await use('look_later', { ...look, at })).toMatch('dropped this lately');
    const other = { ...look, title: 'The parcel' };
    await use('look_later', { ...other, at });
    await caller.deleteRoutine({ id: comingUp()[0].id });
    expect(await use('look_later', { ...other, at })).toMatch('dropped this lately');
  });

  it('says what it took the place of when another had its title', async () => {
    await use('look_later', { ...look, at });
    expect(await use('look_later', { ...look, at })).not.toMatch('took the place');
    const what = 'See whether the other shop answered.';
    expect(await use('look_later', { ...look, what, at })).toMatch(
      `took the place of the one you had set: "${look.what}"`,
    );
    expect(comingUp()).toMatchObject([{ instructions: what }]);
  });

  it('says so too when only the sites or apps are others', async () => {
    await host.say('I offered them 80 on Shop for the lamp, and asked in Stockroom');
    await use('look_later', { ...look, at, sites: [SHOP] });
    expect(await use('look_later', { ...look, at, sites: [SHOP] })).not.toMatch('took the place');
    expect(await use('look_later', { ...look, at, apps: ['Stockroom'] })).toMatch(
      `took the place of the one you had set: "${look.what}" (${SHOP})`,
    );
  });

  it('can be turned off at once, and on again only with a yes', async () => {
    await use('look_later', { ...look, at });
    expect(await use('own_looks', { which: 'all', on: false })).toMatch('dropped');
    expect(comingUp()).toEqual([]);
    expect(await use('look_later', { ...look, at })).toMatch('turned off');
    const on = { which: 'all', on: true };
    expect(await use('own_looks', on)).toMatch('Ask the owner');
    await host.say('yes');
    expect(await use('own_looks', on)).toMatch('You may');
    expect(await use('look_later', { ...look, at })).toMatch('Set.');
  });

  it('is turned on again by no words written before it asked, nor by a yes to something else', async () => {
    await use('own_looks', { which: 'all', on: false });
    const on = { which: 'all', on: true };
    await host.say('yes, the blue lamp');
    expect(await use('own_looks', on)).toMatch('Ask the owner');
    await host.say('yes');
    await host.say('what is the weather in Cardiff');
    expect(await use('own_looks', on)).toMatch('Ask the owner');
    await host.say('yes');
    expect(await use('own_looks', on)).toMatch('You may');
  });

  it('keeps following things through when only the daily look is turned off', async () => {
    await use('look_later', { ...look, at });
    expect(await use('own_looks', { which: 'daily', on: false })).toMatch('still look again');
    expect(comingUp()).toMatchObject([{ title: look.title }]);
    expect(await use('look_later', { ...look, title: 'Another', at })).toMatch('Set.');
  });
});
