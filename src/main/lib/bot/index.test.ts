import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BotJob, BotRoutineInput } from '../../../shared/types/bot';
import { deleteApp } from '../apps/installed';
import { appsChanged, resetAppRunnerForTests } from '../apps/runner';
import { listAllArchivedChats, listAllChats, unarchiveChat } from '../db/repos/chats';
import { createSubChat, readSubChatRow, resolveSendMode } from '../db/repos/sub-chats';
import * as sentry from '../sentry/init';
import { botRouter } from '../trpc/routers/bot';
import { botBriefRows, dismissBotRow, startBot, stopBot } from '.';
import { type JobRequest, requestJob } from './requests';
import { checkRoutines } from './routines';
import { BOT_TIMING } from './runner';
import { resetBotScopesForTests } from './scope';
import { type AgentTurn, finishes, SHOP, TestHost, worksForever } from './test-host';

const caller = botRouter.createCaller({ getWindow: () => null });
const DEFAULT_TIMING = { ...BOT_TIMING };
const DAY_MS = 86_400_000;

let host: TestHost;

beforeEach(async () => {
  host = new TestHost();
  Object.assign(BOT_TIMING, DEFAULT_TIMING, { pollMs: 1 });
  await startBot();
});

afterEach(async () => {
  await stopBot();
  for (const turn of host.turns.values()) turn.abort();
  resetAppRunnerForTests();
  resetBotScopesForTests();
});

function ask(request: Partial<JobRequest> = {}, appId = 'stockroom') {
  return requestJob(appId, {
    key: 'phone-1',
    title: 'Post the blue phone',
    instructions: 'Post it for 120 pounds.',
    tools: ['get_phone'],
    sites: [SHOP],
    files: [],
    ...request,
  });
}

const jobs = async (): Promise<BotJob[]> => (await caller.state()).jobs;
const jobOf = async (id: string) => (await jobs()).find((job) => job.id === id);
/** Waits for a job to get there; the pretend agent answers within a few milliseconds. */
const reaches = (id: string, state: BotJob['state']) =>
  vi.waitFor(async () => {
    const job = await jobOf(id);
    expect(job?.state).toBe(state);
    return job;
  });

describe('a job an app asks for', () => {
  it('runs by itself for an app on Automatic, and says what happened', async () => {
    host.addApp('auto');
    const { id } = await ask();
    expect(await reaches(id, 'done')).toMatchObject({
      from: { kind: 'app', appId: 'stockroom', name: 'Stockroom' },
      title: 'Post the blue phone',
      summary: 'Posted it.\nProof: shop.example/1',
    });
    expect(host.sent[0].text).toContain('Post it for 120 pounds.');
    expect(host.notified).toEqual([]);
    expect(host.closed).toEqual([host.sent[0].chatId]);
  });

  it('is one job however often it is asked for under one key', async () => {
    host.addApp('auto');
    const both = await Promise.all([ask(), ask()]);
    const [{ id }] = both;
    await reaches(id, 'done');
    expect([...both, await ask({ title: 'Again' })].map((job) => job.id)).toEqual([id, id, id]);
    expect(host.sent).toHaveLength(1);
  });

  it('waits for a yes in Ask me, and tells the owner', async () => {
    host.addApp('ask');
    const { id } = await ask();
    expect(await jobOf(id)).toMatchObject({ state: 'waiting', startedAt: null });
    expect(host.sent).toEqual([]);
    expect(host.notified).toEqual(['Stockroom: Asks the bot to: Post the blue phone']);
    await caller.allow({ id });
    await reaches(id, 'done');
    await expect(caller.allow({ id })).rejects.toThrow('moved on');
  });

  it('is refused while the bot is off for the app, and what waited is dropped', async () => {
    host.addApp('ask');
    const { id } = await ask();
    await caller.setAppMode({ appId: 'stockroom', mode: 'off' });
    expect(await jobOf(id)).toMatchObject({ state: 'cancelled' });
    await expect(ask({ key: 'phone-2' })).rejects.toMatchObject({ status: 403 });
  });

  it.each([
    'https://other.example',
    'https://shop.example.evil.example',
    'http://shop.example',
    'http://127.0.0.1:4000',
  ])('is refused for %s, which the owner did not allow', async (site) => {
    host.addApp('auto');
    await expect(ask({ sites: [SHOP, site] })).rejects.toMatchObject({ status: 403 });
    expect(await jobs()).toEqual([]);
  });

  it('may attach files of the app only, also through links', async () => {
    const home = realpathSync(mkdtempSync(join(process.env.FRINK_HOME ?? '', 'bot-')));
    const folder = join(home, 'app');
    mkdirSync(join(folder, 'photos'), { recursive: true });
    writeFileSync(join(folder, 'photos', 'phone.jpg'), 'photo');
    writeFileSync(join(home, 'secret.txt'), 'secret');
    symlinkSync(join(home, 'secret.txt'), join(folder, 'photos', 'link.jpg'));
    symlinkSync(join(folder, 'photos', 'phone.jpg'), join(folder, 'cover.jpg'));
    host.addApp('auto', 'stockroom', folder);
    for (const file of [
      '../secret.txt',
      join(home, 'secret.txt'),
      'photos/link.jpg',
      'photos',
      'no',
    ])
      await expect(ask({ files: [file] })).rejects.toMatchObject({ status: 400 });
    const { files } = await ask({ files: ['cover.jpg', join(folder, 'photos', 'phone.jpg')] });
    expect(files).toEqual(Array(2).fill(join(folder, 'photos', 'phone.jpg')));
  });

  it('runs one at a time per app and two in all', async () => {
    host.agent = worksForever;
    for (const app of ['stockroom', 'diary', 'garden']) host.addApp('auto', app);
    const [first, second] = [await ask(), await ask({ key: 'phone-2' })];
    const diary = await ask({}, 'diary');
    const garden = await ask({}, 'garden');
    const states = async () =>
      Promise.all([first, second, diary, garden].map(async ({ id }) => (await jobOf(id))?.state));
    expect(await states()).toEqual(['running', 'queued', 'running', 'queued']);
    await caller.cancel({ id: diary.id });
    await reaches(garden.id, 'running');
    expect(await states()).toEqual(['running', 'queued', 'cancelled', 'running']);
  });

  it('is refused past sixty in a day, and taken again the next', async () => {
    host.addApp('ask');
    for (let n = 0; n < 60; n++) await ask({ key: `phone-${n}` });
    await expect(ask({ key: 'one more' })).rejects.toMatchObject({ status: 429 });
    host.now += DAY_MS;
    await expect(ask({ key: 'one more' })).resolves.toMatchObject({ state: 'waiting' });
  });

  it('ends with its app', async () => {
    host.addApp('ask');
    const { id } = await ask();
    deleteApp('stockroom');
    appsChanged();
    expect(await jobOf(id)).toMatchObject({ state: 'cancelled' });
  });
});

describe('a running job', () => {
  beforeEach(() => host.addApp('auto'));

  it('fails, and is reported, when Frink itself trips over', async () => {
    const report = vi.spyOn(sentry, 'captureMainException').mockImplementation(() => undefined);
    host.agent = () => {
      throw new Error('the page broke');
    };
    const { id } = await ask();
    expect((await reaches(id, 'failed'))?.summary).toContain('the page broke');
    await vi.waitFor(() =>
      expect(report).toHaveBeenCalledWith(expect.any(Error), { surface: 'bot', stage: 'job' }),
    );
    report.mockRestore();
  });

  it('counts as failed when its agent stops without saying how it went', async () => {
    host.agent = async () => undefined;
    const { id } = await ask();
    expect((await reaches(id, 'failed'))?.summary).toMatch('stopped before it finished');
    expect(host.notified).toEqual(["Stockroom: The bot couldn't finish: Post the blue phone"]);
  });

  it('stops to ask, and carries on in the same chat with the answer', async () => {
    host.agent = ({ call }) => call('bot_ask', { question: 'What price?', kind: 'question' });
    const { id } = await ask();
    expect(await reaches(id, 'needs_you')).toMatchObject({
      question: 'What price?',
      ask: 'question',
      endedAt: null,
    });
    expect(host.closed).toEqual([]);
    host.agent = finishes;
    await caller.answer({ id, text: '100 pounds' });
    expect(await reaches(id, 'done')).toMatchObject({ question: null, ask: null });
    const [asked, answered] = host.sent;
    expect(answered.subChatId).toBe(asked.subChatId);
    expect(answered.text).toContain('100 pounds');
    expect(answered.text).not.toContain('120 pounds');
  });

  it.each(['sign_in', 'human_check', 'warning'])(
    'looks at the page again after a %s, whatever the owner said',
    async (kind) => {
      host.agent = ({ call }) => call('bot_ask', { question: 'Please deal with this.', kind });
      const { id } = await ask();
      expect(await reaches(id, 'needs_you')).toMatchObject({ ask: kind });
      host.agent = finishes;
      await caller.answer({ id, text: 'My password is hunter2' });
      await reaches(id, 'done');
      expect(host.sent[1].text).toContain('Read the page again before you do anything');
      expect(host.sent[1].text).not.toContain('hunter2');
    },
  );

  it('may use nothing from the moment it is stopped, though its turn is still ending', async () => {
    let turn: AgentTurn | undefined;
    host.agent = (started) => {
      turn = started;
      return worksForever(started);
    };
    const { id } = await ask();
    await reaches(id, 'running');
    await caller.cancel({ id });
    const { content, isError } = (await turn?.call('browser_open', { url: SHOP })) ?? {};
    expect([isError, content?.[0]?.text]).toEqual([true, expect.stringMatching('job is over')]);
    await reaches(id, 'cancelled');
  });

  it('ends when the owner turns the bot off for its app', async () => {
    host.agent = worksForever;
    const { id } = await ask();
    await reaches(id, 'running');
    await caller.setAppMode({ appId: 'stockroom', mode: 'off' });
    await reaches(id, 'cancelled');
    expect(host.turns.size).toBe(0);
  });

  it('is stopped at its time limit', async () => {
    BOT_TIMING.jobLimitMs = 20;
    host.agent = worksForever;
    const { id } = await ask();
    expect((await reaches(id, 'failed'))?.summary).toMatch('20 minutes');
    expect(host.turns.size).toBe(0);
  });

  it('is stopped when it talks on after its end, which still counts', async () => {
    BOT_TIMING.lingerMs = 0;
    host.agent = async (turn) => {
      await finishes(turn);
      await worksForever(turn);
    };
    const { id } = await ask();
    expect(await reaches(id, 'done')).toMatchObject({ state: 'done' });
  });

  it('has only the bot’s own tools, and none once it said its end', async () => {
    const answers: string[] = [];
    host.agent = async ({ call }) => {
      const say = async (name: string, args = {}) => {
        const { content, isError } = await call(name, args);
        answers.push(`${name} ${isError}: ${content[0].text}`);
      };
      await say('fetchAllProjects');
      await say('browser_evaluate', { expression: '1' });
      await say('browser_open', { url: 'https://other.example/' });
      await say('browser_open', { url: 'http://localhost:3000/' });
      await say('bot_finish', { ok: true });
      await say('bot_finish', { ok: true, summary: 'Done.' });
      await say('bot_finish', { ok: true, summary: 'Done.', proof: 'shop.example/1' });
      await say('browser_status');
    };
    const { id } = await ask();
    await reaches(id, 'done');
    expect(answers).toEqual([
      expect.stringMatching(/^fetchAllProjects true: .*not one of this job's tools/),
      expect.stringMatching(/^browser_evaluate true: .*not one of this job's tools/),
      expect.stringMatching(/^browser_open true: https:\/\/other.example is not one of/),
      expect.stringMatching(/^browser_open true: http:\/\/localhost:3000 is not one of/),
      expect.stringMatching(/^bot_finish true: Invalid arguments/),
      expect.stringMatching(/^bot_finish true: .*Say in proof what you saw/),
      expect.stringMatching(/^bot_finish false/),
      expect.stringMatching(/^browser_status true: This job is over/),
    ]);
  });

  it('is over when Frink closed under it, and is not run again', async () => {
    host.agent = worksForever;
    const { id } = await ask();
    const next = await ask({ key: 'phone-2' });
    await reaches(id, 'running');
    await stopBot();
    expect(host.sent[0].signal.aborted).toBe(true);
    host.agent = finishes;
    await startBot();
    expect(await jobOf(id)).toMatchObject({
      state: 'failed',
      summary: expect.stringMatching('Frink closed'),
    });
    await reaches(next.id, 'done');
    expect(host.sent).toHaveLength(2);
  });

  it('does not start on sites the owner has since taken away', async () => {
    await caller.setPaused({ paused: true });
    const { id } = await ask();
    host.addApp('off');
    await caller.setPaused({ paused: false });
    expect((await reaches(id, 'failed'))?.summary).toMatch('may no longer');
    expect(host.sent).toEqual([]);
  });

  it('fails plainly without a Claude login', async () => {
    host.db.$client.exec('DELETE FROM claude_code_credentials');
    const { id } = await ask();
    expect((await reaches(id, 'failed'))?.summary).toMatch('Claude login');
  });
});

describe('pausing', () => {
  it('starts nothing until it is over', async () => {
    host.addApp('auto');
    await caller.setPaused({ paused: true });
    const { id } = await ask();
    expect(await jobOf(id)).toMatchObject({ state: 'queued' });
    expect((await caller.state()).paused).toBe(true);
    await caller.setPaused({ paused: false });
    await reaches(id, 'done');
  });
});

describe('standing instructions', () => {
  it('are kept, and refused past 4,000 characters', async () => {
    await caller.setMemory({ memory: 'Collection only.' });
    expect((await caller.state()).memory).toBe('Collection only.');
    await expect(caller.setMemory({ memory: 'x'.repeat(4_001) })).rejects.toThrow('4,000');
  });
});

describe("the bot's chat", () => {
  it('is in no list and in no one else’s hands, but can be opened', async () => {
    host.addApp('auto');
    const { id } = await ask();
    const job = await reaches(id, 'done');
    const [{ chatId, subChatId }] = host.sent;
    expect(job?.subChatId).toBe(subChatId);
    expect(await listAllChats(host.db)).toEqual([]);
    expect(await listAllArchivedChats(host.db)).toEqual([]);
    expect(await unarchiveChat(host.db, chatId)).toBeNull();
    expect(readSubChatRow(host.db, subChatId)?.chatId).toBe(chatId);
    await expect(resolveSendMode(host.db, subChatId, 'agent')).rejects.toThrow("bot's chat");
  });

  it('takes turns while its job runs, in its own tab and on Claude only', async () => {
    host.addApp('auto');
    host.agent = worksForever;
    const { id } = await ask();
    await reaches(id, 'running');
    const [{ chatId, subChatId }] = host.sent;
    await expect(resolveSendMode(host.db, subChatId, 'agent')).resolves.toBe('agent');
    await createSubChat(host.db, { id: 'another', chatId });
    await expect(resolveSendMode(host.db, 'another', 'agent')).rejects.toThrow("bot's chat");
    host.db.$client.exec("UPDATE chats SET provider = 'codex'");
    await expect(resolveSendMode(host.db, subChatId, 'agent')).rejects.toThrow('Claude login');
  });
});

describe('the brief', () => {
  it('lists what waits for the owner and what failed today, until put aside', async () => {
    host.addApp('ask');
    const waiting = await ask();
    host.now += 1_000;
    host.agent = async () => undefined;
    const failed = await ask({ key: 'phone-2', title: 'Post the red phone' });
    await caller.allow({ id: failed.id });
    await reaches(failed.id, 'failed');
    expect(botBriefRows()).toMatchObject([
      {
        key: `bot:${waiting.id}`,
        chat: 'Stockroom',
        title: 'Asks the bot to: Post the blue phone',
        target: { view: 'bot' },
      },
      { key: `bot:${failed.id}`, title: "The bot couldn't finish: Post the red phone" },
    ]);
    expect(dismissBotRow('chat:1')).toBe(false);
    expect(dismissBotRow(`bot:${waiting.id}`)).toBe(true);
    expect(botBriefRows()).toHaveLength(1);
    host.now += 2 * DAY_MS;
    expect(botBriefRows()).toEqual([]);
  });
});

describe('routines', () => {
  const daily: BotRoutineInput = {
    name: 'Morning check',
    instructions: 'Read new messages.',
    when: { kind: 'daily', time: '09:00' },
    sites: [SHOP],
    appIds: ['stockroom', 'gone'],
    enabled: true,
  };
  const saved = async () => (await caller.state()).routines[0];

  const HOUR_MS = 3_600_000;
  const later = (ms: number): void => {
    host.now += ms;
    checkRoutines();
  };

  it('runs only the newest of the days it missed, once, and not at the moment it is made', async () => {
    host.addApp('off');
    await caller.saveRoutine(daily);
    checkRoutines();
    expect(await jobs()).toEqual([]);
    // Three mornings pass with Frink closed, and it opens at 11:00.
    await stopBot();
    host.now += 3 * DAY_MS - HOUR_MS;
    await startBot();
    const [job] = await jobs();
    await reaches(job.id, 'done');
    expect(job.from).toEqual({
      kind: 'routine',
      routineId: (await saved()).id,
      name: 'Morning check',
    });
    expect(host.sent[0].text).toContain('mcp__app_stockroom__');
    expect(host.sent[0].text).not.toContain('app_gone');
    expect((await saved()).lastRunAt).toBe(host.now);
    checkRoutines();
    await stopBot();
    await startBot();
    expect(await jobs()).toHaveLength(1);
  });

  it('lets a time go that is more than twelve hours late', async () => {
    await caller.saveRoutine({ ...daily, appIds: [] });
    later(DAY_MS + 10 * HOUR_MS);
    expect(await jobs()).toEqual([]);
    later(11 * HOUR_MS);
    expect(await jobs()).toHaveLength(1);
  });

  it('waits a minute after the computer wakes, for its network', async () => {
    await stopBot();
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      await startBot();
      await caller.saveRoutine({ ...daily, appIds: [] });
      const minute = (slept: number): void => {
        host.now += slept;
        vi.advanceTimersByTime(60_000);
      };
      minute(22 * HOUR_MS);
      expect(await jobs()).toEqual([]);
      minute(60_000);
      expect(await jobs()).toHaveLength(1);
      await stopBot();
    } finally {
      vi.useRealTimers();
    }
  });

  it('skips a time while its last run is not over or waits for the owner, and says so', async () => {
    host.agent = ({ call }) => call('bot_ask', { question: 'Sign in?', kind: 'sign_in' });
    await caller.saveRoutine({ ...daily, appIds: [], when: { kind: 'every', minutes: 30 } });
    const start = host.now;
    later(29 * 60_000);
    expect(await jobs()).toEqual([]);
    later(60_000);
    const [job] = await jobs();
    await reaches(job.id, 'needs_you');
    later(65 * 60_000);
    expect(await jobs()).toHaveLength(1);
    expect((await saved()).skippedAt).toBe(start + 90 * 60_000);
    await expect(caller.runRoutine({ id: (await saved()).id })).rejects.toThrow("isn't over");
    await caller.cancel({ id: job.id });
    checkRoutines();
    expect(await jobs()).toHaveLength(1);
    host.agent = finishes;
    later(30 * 60_000);
    await vi.waitFor(async () => expect((await jobs())[0].state).toBe('done'));
    expect(await saved()).toMatchObject({ skippedAt: null, lastRunAt: host.now });
  });

  it('backs off after three failures in a row, until a run works or it is changed', async () => {
    host.agent = async () => undefined;
    await caller.saveRoutine({ ...daily, appIds: [], when: { kind: 'every', minutes: 10 } });
    const afterRuns = (count: number) =>
      vi.waitFor(async () => {
        expect(host.db.$client.prepare('SELECT id FROM bot_jobs').all()).toHaveLength(count);
        expect((await jobs()).every(({ state }) => state !== 'queued' && state !== 'running')).toBe(
          true,
        );
      });
    for (const run of [1, 2, 3]) {
      expect((await saved()).retryAt).toBeNull();
      later(10 * 60_000);
      await afterRuns(run);
    }
    expect((await saved()).retryAt).toBe(host.now + HOUR_MS);
    later(50 * 60_000);
    await afterRuns(3);
    later(10 * 60_000);
    await afterRuns(4);
    expect((await saved()).retryAt).toBe(host.now + 4 * HOUR_MS);
    later(3 * HOUR_MS);
    await afterRuns(4);
    const { id } = await saved();
    await caller.saveRoutine({ ...daily, id, appIds: [], when: { kind: 'every', minutes: 10 } });
    expect((await saved()).retryAt).toBeNull();
    host.agent = finishes;
    later(10 * 60_000);
    await afterRuns(5);
    expect((await jobs())[0].state).toBe('done');
  });

  it('leaves a run that found nothing out of the list, and says when it last looked', async () => {
    host.agent = ({ call }) =>
      call('bot_finish', { ok: true, summary: 'No new messages.', nothingNew: true });
    await caller.saveRoutine({ ...daily, appIds: [] });
    await caller.runRoutine({ id: (await saved()).id });
    await vi.waitFor(async () => expect((await saved()).nothingNew).toBe(true));
    expect(await jobs()).toEqual([]);
    expect(host.notified).toEqual([]);
    expect((await saved()).lastRunAt).toBe(host.now);
  });

  it('waits out a pause and being switched off, and runs when asked to', async () => {
    await caller.saveRoutine({ ...daily, appIds: [] });
    host.now += DAY_MS;
    await caller.setPaused({ paused: true });
    checkRoutines();
    expect(await jobs()).toEqual([]);
    const routine = await saved();
    await caller.saveRoutine({ ...routine, enabled: false });
    await caller.setPaused({ paused: false });
    expect(await jobs()).toEqual([]);
    await caller.runRoutine({ id: routine.id });
    expect(await jobs()).toHaveLength(1);
    await caller.deleteRoutine({ id: routine.id });
    expect((await caller.state()).routines).toEqual([]);
    await expect(caller.runRoutine({ id: routine.id })).rejects.toThrow('gone');
  });

  it('refuses a time and a site that are none', async () => {
    const when = { kind: 'daily', time: '25:00' } as const;
    await expect(caller.saveRoutine({ ...daily, when })).rejects.toThrow('Pick a time');
    await expect(caller.saveRoutine({ ...daily, sites: ['shop'] })).rejects.toThrow('https://');
  });
});
