import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BotRoutineInput, BotRoutineWhen } from '../../../../shared/types/bot';
import { claudeCodeCredentials } from '../../db/schema';
import { setAppBotMode, setAppTells } from '../../apps';
import { findApp, saveApp } from '../../apps/installed';
import { appsChanged, resetAppRunnerForTests } from '../../apps/runner';
import { botRouter } from '../../trpc/routers/bot';
import { setPaused, startBot, stopBot } from '..';
import { callHomeTool } from '../home/tools';
import { botHost } from '../host';
import { tellNews } from '../news';
import { requestJob } from '../requests';
import { checkRoutines, deleteRoutine, saveRoutine, startOnNews } from '../routines';
import { BOT_TIMING, startJobs } from '../runner';
import { resetBotScopesForTests } from '../scope';
import { isBotChat, jobsIn, shownJobs } from '../store';
import { finishes, SHOP, TestHost } from '../test-host';

const caller = botRouter.createCaller({ getWindow: () => null });
const DEFAULT_TIMING = { ...BOT_TIMING };
const BOUGHT = { kind: 'event', appId: 'stockroom', event: 'bought', words: 'Bought' } as const;
const OFFER: BotRoutineInput = {
  name: 'Offer',
  instructions: 'OLD words.',
  when: { kind: 'daily', time: '09:00' },
  sites: [SHOP],
  appIds: [],
  isReminder: false,
};
// The test day is Thursday 11 June 2026.
const nine = new Date(2026, 5, 11, 9).getTime();
const resetsAt = nine + 3 * 3_600_000;

let host: TestHost;
/** Lets a turn that met the limit end, for an owner who acts while it still runs. */
let endTurn: () => void;

beforeEach(async () => {
  host = new TestHost();
  Object.assign(BOT_TIMING, DEFAULT_TIMING, { pollMs: 1 });
  host.now = nine - 3_600_000;
  host.addApp('auto');
  const app = findApp('stockroom');
  if (!app?.local?.bot) throw new Error('not added');
  const bot = { ...app.local.bot, tells: { bought: BOUGHT.words } };
  saveApp({ ...app, local: { ...app.local, bot } });
  appsChanged();
  await startBot();
});
afterEach(async () => {
  await stopBot();
  for (const turn of host.turns.values()) turn.abort();
  resetAppRunnerForTests();
  resetBotScopesForTests();
});

const sent = (): string[] => host.sent.slice(1).map(({ text }) => text);
const runs = () => shownJobs(host.db).filter(({ key }) => !key.startsWith('frink-news:'));

/** The first turn meets the limit before it did anything, and the owner does this while the job waits
 * for the reset, or while that turn still runs. */
async function atLimit(when: 'waits' | 'runs', start: () => void, act: () => void) {
  botHost.limitBeforeWork = () => ({ resetsAt });
  host.agent = () => new Promise((resolve) => (endTurn = resolve));
  await start();
  await vi.waitFor(() => expect(host.sent).toHaveLength(1));
  const isSentBack = () => vi.waitFor(() => expect(jobsIn(host.db, ['running'])).toEqual([]));
  if (when === 'waits') {
    endTurn();
    await isSentBack();
  }
  await act();
  endTurn();
  await isSentBack();
}

/** The limit resets, and everything that may run does. */
async function reset(): Promise<void> {
  botHost.limitBeforeWork = () => null;
  host.agent = finishes;
  host.now = resetsAt + 60_000;
  startJobs();
  await vi.waitFor(() => expect(jobsIn(host.db, ['queued', 'running'])).toEqual([]));
}

const due = (when: BotRoutineWhen = OFFER.when) => {
  const id = saveRoutine({ ...OFFER, when });
  const start = () => {
    host.now = nine;
    checkRoutines();
  };
  return { id, start };
};
const skip = (id: string, back: boolean) =>
  callHomeTool({ name: 'skip', arguments: { id, first: '2026-06-11', last: '2026-06-11', back } });

describe.each(['waits', 'runs'] as const)('a job at the usage limit, while it %s', (when) => {
  it('is dropped with the task the owner deletes', async () => {
    const { id, start } = due();
    await atLimit(when, start, () => deleteRoutine(id));
    await reset();
    expect(sent()).toEqual([]);
    expect(runs().map(({ state }) => state)).toEqual(['cancelled']);
  });

  it('never runs with the old words of a task the owner changed', async () => {
    const { id, start } = due();
    await atLimit(when, start, () => saveRoutine({ ...OFFER, id, instructions: 'NEW words.' }));
    await reset();
    expect(sent()).toEqual([]);
  });

  it('is dropped on a day the owner leaves out', async () => {
    const { id, start } = due();
    await atLimit(when, start, () => skip(id, false));
    await reset();
    expect(sent()).toEqual([]);
  });

  it('runs once on a day that is left out and back again', async () => {
    const { id, start } = due();
    await atLimit(when, start, async () => {
      await skip(id, false);
      await skip(id, true);
    });
    await reset();
    expect(sent()).toHaveLength(1);
  });

  it('runs after the reset when the owner changes nothing', async () => {
    const { start } = due();
    await atLimit(when, start, () => undefined);
    await reset();
    expect(sent()).toHaveLength(1);
  });

  it('still runs this year, with the new words, when it comes once a year', async () => {
    const yearly: BotRoutineWhen = { kind: 'monthly', day: 11, months: [6], time: '09:00' };
    const { id, start } = due(yearly);
    const change = () => saveRoutine({ ...OFFER, when: yearly, id, instructions: 'NEW words.' });
    await atLimit(when, start, change);
    await reset();
    checkRoutines();
    await vi.waitFor(() => expect(jobsIn(host.db, ['queued', 'running'])).toEqual([]));
    checkRoutines();
    expect(sent()).toEqual([expect.stringMatching(/NEW words/)]);
  });

  // What waits is told the moment it becomes a reminder, so a change after that is for the next one.
  const early = when === 'waits' ? 1 : 0;
  it.each<[string, number, ('reminder' | 'later' | 'out' | 'back' | 'words')[]]>([
    ['told once, changed twice', 1, ['reminder', 'reminder']],
    ['told once, changed before that', 1, ['words', 'reminder']],
    ['told at its new time', 1 + early, ['reminder', 'later']],
    ['left out after that', early, ['reminder', 'out']],
    ['left out after that, and back', 1, ['reminder', 'out', 'back']],
    ['left out before that', 0, ['out', 'reminder']],
    ['work that is left out first', 0, ['out', 'words']],
  ])('changes once a year, over and over: %s', async (_, told, changes) => {
    const yearly: BotRoutineWhen = { kind: 'monthly', day: 11, months: [6], time: '09:00' };
    const { id, start } = due(yearly);
    let now: BotRoutineInput = { ...OFFER, id, when: yearly };
    const change = async (each: (typeof changes)[number]) => {
      if (each === 'out' || each === 'back') return void (await skip(id, each === 'back'));
      now = { ...now, instructions: 'NEW words.', isReminder: each !== 'words' };
      if (each === 'later') now.when = { ...yearly, time: '11:00' };
      saveRoutine(now);
    };
    await atLimit(when, start, async () => {
      for (const each of changes) await change(each);
    });
    checkRoutines();
    await reset();
    checkRoutines();
    await vi.waitFor(() => expect(jobsIn(host.db, ['queued', 'running'])).toEqual([]));
    expect(sent()).toEqual([]);
    const said = runs().filter(({ state }) => state === 'done');
    expect(said.map(({ summary }) => summary)).toEqual(
      Array(told).fill(expect.stringMatching(/NEW words\.$/)),
    );
  });

  it('runs for its news with the new words, and its old chat stays the bot’s', async () => {
    const id = saveRoutine({ ...OFFER, when: BOUGHT });
    const start = () => tellNews('stockroom', { key: '1', event: 'bought', text: 'A phone' });
    const change = () => saveRoutine({ ...OFFER, when: BOUGHT, id, instructions: 'NEW words.' });
    await atLimit(when, start, change);
    await reset();
    startOnNews();
    await vi.waitFor(() => expect(runs().map(({ state }) => state)).toContain('done'));
    expect(sent()).toEqual([expect.stringMatching(/NEW words[\s\S]*A phone/)]);
    expect(isBotChat(host.db, host.sent[0].chatId)).toBe(true);
  });

  it('is dropped once its news is turned off', async () => {
    saveRoutine({ ...OFFER, when: BOUGHT });
    const start = () => tellNews('stockroom', { key: '1', event: 'bought', text: 'A phone' });
    await atLimit(when, start, () => setAppTells('stockroom', false));
    await reset();
    expect(sent()).toEqual([]);
  });

  it('waits for a yes once its app has to ask, and runs on that', async () => {
    const job = { key: '1', title: 'Post', instructions: 'Post.', tools: [], sites: [SHOP] };
    const start = () => requestJob('stockroom', { ...job, files: [] });
    await atLimit(when, start, () => setAppBotMode('stockroom', 'ask'));
    await reset();
    expect(sent()).toEqual([]);
    expect(host.notified.at(-1)).toContain('Stockroom asks: Post. Shall I?');
    await caller.decide({ id: runs()[0].id, say: 'yes' });
    await vi.waitFor(() => expect(runs()[0].state).toBe('done'));
  });
});

it.each(['waits', 'runs'] as const)(
  'an answered run goes with its deleted task, while it %s',
  async (when) => {
    const { id, start } = due();
    host.agent = ({ call }) => call('bot_ask', { question: 'Which one?', kind: 'question' });
    start();
    await vi.waitFor(() => expect(runs()[0].state).toBe('needs_you'));
    host.sent.length = 0;
    const answer = () => caller.answer({ id: runs()[0].id, text: 'The blue one' });
    await atLimit(when, answer, () => deleteRoutine(id));
    await reset();
    expect(sent()).toEqual([]);
  },
);

it('stays stopped when the owner stops it just as its turn meets the limit', async () => {
  const { start } = due();
  let close: () => void = () => undefined;
  const stopTurn = vi.fn(() => new Promise<void>((resolve) => (close = resolve)));
  Object.assign(botHost, { stopTurn });
  const stop = async () => {
    endTurn();
    await vi.waitFor(() => expect(stopTurn).toHaveBeenCalled());
    await caller.cancel({ id: runs()[0].id });
    close();
  };
  await atLimit('runs', start, stop);
  await reset();
  expect(sent()).toEqual([]);
  expect(runs().map(({ state }) => state)).toEqual(['cancelled']);
});

it('leaves no question of a deleted task, nor an answer that starts it', async () => {
  const { id, start } = due();
  host.agent = ({ call }) => call('bot_ask', { question: 'Which one?', kind: 'question' });
  start();
  await vi.waitFor(() => expect(runs()[0].state).toBe('needs_you'));
  deleteRoutine(id);
  expect(runs()[0].state).toBe('cancelled');
  await expect(caller.answer({ id: runs()[0].id, text: 'The blue one' })).rejects.toThrow();
  expect(host.sent).toHaveLength(1);
});

it('asks nothing anymore for a task that was deleted while it worked', async () => {
  const { id, start } = due();
  let ask: () => void = () => undefined;
  host.agent = async ({ call }) => {
    await new Promise<void>((resolve) => (ask = resolve));
    await call('bot_ask', { question: 'Which one?', kind: 'question' });
  };
  start();
  await vi.waitFor(() => expect(host.sent).toHaveLength(1));
  deleteRoutine(id);
  ask();
  await vi.waitFor(() => expect(runs()[0].state).toBe('cancelled'));
  expect(host.notified).toEqual([]);
});

it('still tells what came of a task that was deleted while it worked', async () => {
  const { id, start } = due();
  let end: () => void = () => undefined;
  host.agent = async (turn) => {
    await new Promise<void>((resolve) => (end = resolve));
    await finishes(turn);
  };
  start();
  await vi.waitFor(() => expect(host.sent).toHaveLength(1));
  deleteRoutine(id);
  end();
  await vi.waitFor(() => expect(runs()[0].state).toBe('done'));
  expect(host.notified).toHaveLength(1);
});

it('a run that never began and is tried again goes with its deleted task', async () => {
  const { id, start } = due();
  const [login] = host.db.select().from(claudeCodeCredentials).all();
  host.db.delete(claudeCodeCredentials).run();
  start();
  await vi.waitFor(() => expect(runs()[0].state).toBe('failed'));
  host.db.insert(claudeCodeCredentials).values(login).run();
  setPaused(true);
  await caller.retry({ id: runs()[0].id });
  deleteRoutine(id);
  setPaused(false);
  await reset();
  expect(host.sent).toEqual([]);
});

it('goes on after the reset with what the owner answered, though its task changed', async () => {
  const { id, start } = due();
  host.agent = ({ call }) => call('bot_ask', { question: 'Which one?', kind: 'question' });
  start();
  await vi.waitFor(() => expect(runs()[0].state).toBe('needs_you'));
  host.sent.length = 0;
  const answer = () => caller.answer({ id: runs()[0].id, text: 'The blue one' });
  await atLimit('waits', answer, () => saveRoutine({ ...OFFER, id, instructions: 'NEW words.' }));
  await reset();
  expect(sent()).toEqual([expect.stringContaining('The blue one')]);
});
