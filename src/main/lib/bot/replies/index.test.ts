import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BOT_REPLY_TIMES, type BotReplyTimes } from '../../../../shared/lib/bot/replies';
import { setAppBotMode } from '../../apps';
import * as database from '../../db';
import { botRouter } from '../../trpc/routers/bot';
import { retryJob, startBot, stopBot } from '..';
import { setHomeTools } from '../home/registry';
import { type JobRequest, requestJob } from '../requests';
import { BOT_TIMING, startJobs } from '../runner';
import { resetBotScopesForTests } from '../scope';
import { type BotJobRow, getJob, moveJob } from '../store';
import { SHOP, TestHost } from '../test-host';
import { beginsAt, readReplyTimes, saveReplyTimes } from '.';

const caller = botRouter.createCaller({ getWindow: () => null });
const timing = { ...BOT_TIMING };
const MINUTE = 60_000;
const at = (time: string, day = 10): number => {
  const [hours, minutes] = time.split(':').map(Number);
  return new Date(2026, 5, day, hours, minutes).getTime();
};
let host: TestHost;

beforeEach(async () => {
  host = new TestHost();
  vi.spyOn(database, 'getDatabase').mockImplementation(() => host.db);
  // The longest wait: 120 seconds, of which the work itself takes 30. Never the same number twice, as
  // the ids of two jobs asked for in one millisecond differ only by it.
  let drawn = 0;
  vi.spyOn(Math, 'random').mockImplementation(() => 1 - ++drawn / 1e9);
  Object.assign(BOT_TIMING, timing, { pollMs: 1 });
  await startBot();
  host.addApp('auto');
});
afterEach(async () => {
  await stopBot();
  setHomeTools(null);
  resetBotScopesForTests();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const ask = (key: string, request: Partial<JobRequest> = {}) =>
  requestJob('stockroom', {
    key,
    title: `Do ${key}`,
    instructions: 'Answer the buyer.',
    tools: [],
    sites: [SHOP],
    files: [],
    ...request,
  });
const reply = (key: string) => ask(key, { isReply: true });
const stateOf = (id: string) => getJob(host.db, id)?.state;
const reaches = (id: string, state: BotJobRow['state']) =>
  vi.waitFor(() => expect(stateOf(id)).toBe(state));
const beginOf = (id: string) => beginsAt(getJob(host.db, id)!);
const goTo = (time: number): void => {
  host.now = time;
  startJobs();
};

describe('an answer to somebody', () => {
  it('waits, while the other jobs of its app go on', async () => {
    const { id } = await reply('answer');
    const other = await ask('listing');
    await reaches(other.id, 'done');
    expect(stateOf(id)).toBe('queued');
    expect(beginOf(id)).toBe(host.now + 90_000);
    goTo(host.now + 89_000);
    expect(stateOf(id)).toBe('queued');
    goTo(host.now + 1_000);
    await reaches(id, 'done');
  });

  it('begins by itself once its time is there', async () => {
    saveReplyTimes({ wait: { from: 30, to: 31 }, quiet: null });
    const { id } = await reply('answer');
    expect(stateOf(id)).toBe('queued');
    host.now += 1_000;
    await vi.waitFor(() => expect(stateOf(id)).toBe('done'), { timeout: 3_000 });
  });

  it('takes the work itself off the wait, and never waits less than nothing', async () => {
    saveReplyTimes({ wait: { from: 0, to: 10 }, quiet: null });
    const { id } = await reply('answer');
    await reaches(id, 'done');
  });

  it('is still held after Frink opens again', async () => {
    const { id } = await reply('answer');
    await stopBot();
    host.now += 10_000;
    await startBot();
    expect(stateOf(id)).toBe('queued');
    await stopBot();
    host.now += 5 * MINUTE;
    await startBot();
    await reaches(id, 'done');
  });

  it('shows when it goes, in its chat and to the bot', async () => {
    const { id } = await reply('answer');
    const { items, replyTimes } = await caller.home();
    expect(items.find((item) => item.id === id)?.beginsAt).toBe(host.now + 90_000);
    expect(replyTimes).toEqual(BOT_REPLY_TIMES);
    const { content } = await host.use('tasks');
    expect(JSON.stringify(content)).toContain('12:01');
  });
});

describe('quiet hours', () => {
  it('hold an answer until they are over, and then as long as it would have waited', async () => {
    host.now = at('02:00');
    const { id } = await reply('answer');
    const other = await ask('listing');
    await reaches(other.id, 'done');
    expect(beginOf(id)).toBe(at('09:00') + 90_000);
    goTo(at('09:01'));
    expect(stateOf(id)).toBe('queued');
    goTo(at('09:02'));
    await reaches(id, 'done');
  });

  it.each<[string, BotReplyTimes['quiet'], number, number]>([
    ['its wait ends in them', { from: '00:00', to: '09:00' }, at('23:59'), at('09:00', 11)],
    [
      'they cross midnight, before it',
      { from: '22:30', to: '07:15' },
      at('23:00'),
      at('07:15', 11),
    ],
    ['they cross midnight, after it', { from: '22:30', to: '07:15' }, at('03:00'), at('07:15')],
    ['it is outside them', { from: '22:30', to: '07:15' }, at('12:00'), at('12:00')],
    ['they are off', null, at('03:00'), at('03:00')],
    ['they last no time', { from: '09:00', to: '09:00' }, at('09:00'), at('09:00')],
  ])('count when %s', (_, quiet, createdAt, from) => {
    saveReplyTimes({ ...BOT_REPLY_TIMES, quiet });
    // SAFETY: only these two are read.
    const job = { createdAt, waitMs: 90_000 } as BotJobRow;
    expect(beginsAt(job, createdAt)).toBe(from + 90_000);
  });

  it('hold what was due before them but could not begin yet', () => {
    // SAFETY: only these two are read.
    const job = { createdAt: at('23:50', 9), waitMs: 90_000 } as BotJobRow;
    expect(beginsAt(job, at('00:10'))).toBe(at('09:00') + 90_000);
    expect(beginsAt(job, at('09:01'))).toBe(at('09:00') + 90_000);
    expect(beginsAt(job, at('12:00'))).toBeNull();
  });

  it('follow what the owner sets meanwhile, by hand or in words', async () => {
    host.now = at('08:00');
    const { id } = await reply('answer');
    await caller.setReplyTimes({ ...BOT_REPLY_TIMES, quiet: { from: '00:00', to: '10:00' } });
    expect(beginOf(id)).toBe(at('10:00') + 90_000);
    host.now += 5 * MINUTE;
    await caller.home();
    await host.use('reply_times', { quiet: null });
    await reaches(id, 'done');
  });
});

describe('what the owner decides goes at once', () => {
  beforeEach(() => void (host.now = at('03:00')));

  it('when they say yes to an answer', async () => {
    await setAppBotMode('stockroom', 'ask');
    const { id } = await reply('answer');
    expect(stateOf(id)).toBe('waiting');
    await caller.decide({ id, say: 'yes' });
    await reaches(id, 'done');
  });

  it('when they answer a question it asked, or press Try again', async () => {
    host.agent = ({ call }) => call('bot_ask', { kind: 'question', question: 'Take 90?' });
    const { id } = await reply('answer');
    goTo(at('09:05'));
    await reaches(id, 'needs_you');
    host.now = at('03:00', 11);
    host.agent = ({ call }) => call('bot_finish', { ok: false, summary: 'No luck.' });
    await caller.answer({ id, text: 'Yes' });
    await reaches(id, 'failed');
    host.agent = ({ call }) => call('bot_finish', { ok: true, summary: 'Sent.', proof: 'Seen.' });
    retryJob(id);
    await reaches(id, 'done');
  });

  it('also when it never began before it failed', async () => {
    const { id } = await reply('answer');
    moveJob(host.db, id, ['queued'], { state: 'failed' });
    retryJob(id);
    await reaches(id, 'done');
  });
});

describe('the setting', () => {
  it('is 30 to 120 seconds and midnight to 9 until they change it', () => {
    expect(readReplyTimes()).toEqual({
      wait: { from: 30, to: 120 },
      quiet: { from: '00:00', to: '09:00' },
    });
  });

  it('changes only what they told the bot, and turns round a wait that is backwards', async () => {
    await caller.home();
    const said = await host.use('reply_times', { wait: { from: 300, to: 60 } });
    expect(JSON.stringify(said.content)).toContain('60 to 300 seconds');
    expect(readReplyTimes()).toEqual({ ...BOT_REPLY_TIMES, wait: { from: 60, to: 300 } });
    const now = await host.use('reply_times');
    expect(JSON.stringify(now.content)).toContain('Quiet hours: 00:00 to 09:00');
    const refused = await host.use('reply_times', { quiet: { from: 'nine', to: '10:00' } });
    expect(refused.isError).toBe(true);
    await expect(
      caller.setReplyTimes({ ...BOT_REPLY_TIMES, wait: { from: 1, to: 99_999 } }),
    ).rejects.toThrow();
  });
});
