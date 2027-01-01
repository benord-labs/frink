import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SEND_IT } from '../../../shared/lib/bot/queue';
import type { BotJobState, BotRoutineInput } from '../../../shared/types/bot';
import { setAppBotMode } from '../apps';
import { appsBot } from '../apps/host';
import { deleteApp, findApp } from '../apps/installed';
import { appsChanged, resetAppRunnerForTests } from '../apps/runner';
import * as database from '../db';
import { setPreference } from '../db/repos/composer-settings';
import {
  createChat,
  getChatById,
  listAllArchivedChats,
  listAllChats,
  unarchiveChat,
} from '../db/repos/chats';
import { claudeCodeCredentials } from '../db/schema';
import { readTranscript } from '../db/repos/sub-chat-messages';
import { createSubChat, readSubChatRow, resolveSendMode } from '../db/repos/sub-chats';
import { getOrStartDynamicChatMcpUrl } from '../mcp/dynamic-chat-server';
import { getChannelToken } from '../mcp/execution-identity';
import * as sentry from '../sentry/init';
import { onExecuteRequest, sendMessage } from '../socket/client';
import { steerActiveTurn } from '../socket/steering';
import { botRouter } from '../trpc/routers/bot';
import { getRouter } from '../trpc/routers/chats/get';
import { botBriefRows, dismissBotRow, startBot, stopBot } from '.';
import { botHost } from './host';
import { type JobRequest, requestJob, retryJob } from './requests';
import { checkRoutines, comingUp, saveRoutine } from './routines';
import { BOT_TIMING, startJobs } from './runner';
import { botScope, resetBotScopesForTests } from './scope';
import { saveAsksToSend } from './sends/setting';
import * as store from './store';
import { type AgentTurn, finishes, SHOP, TestHost, worksForever } from './test-host';
import { repeatSchemas } from './when';

const caller = botRouter.createCaller({ getWindow: () => null });
const save = async (routine: BotRoutineInput) => saveRoutine(routine);
const DEFAULT_TIMING = { ...BOT_TIMING };
/** How it sends in Frink; the test host stands in for it everywhere else. */
const SEND = botHost.send;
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

const jobs = async () => store.shownJobs(host.db);
const jobOf = async (id: string) => store.getJob(host.db, id);
const rules = () => store.readMemory(host.db);
const setRules = (memory: string) => caller.setMemory({ memory, shown: rules() });
/** Waits for a job to get there; the pretend agent answers within a few milliseconds. */
const reaches = (id: string, state: BotJobState) =>
  vi.waitFor(async () => {
    const job = await jobOf(id);
    expect(job?.state).toBe(state);
    return job;
  });

describe('a job an app asks for', () => {
  it('runs by itself for an app that may always, and says what happened', async () => {
    host.addApp('auto');
    const { id } = await ask();
    expect(await reaches(id, 'done')).toMatchObject({
      sourceName: 'Stockroom',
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

  it('waits for a yes from an app that has to ask, and tells the owner', async () => {
    host.addApp('ask');
    const { id } = await ask();
    expect(await jobOf(id)).toMatchObject({ state: 'waiting', startedAt: null });
    expect(host.sent).toEqual([]);
    expect(host.notified).toEqual(['Pip: Stockroom asks: Post the blue phone. Shall I?']);
    await caller.decide({ id, say: 'yes' });
    await reaches(id, 'done');
    await expect(caller.decide({ id, say: 'yes' })).rejects.toThrow('moved on');
  });

  it('is refused while the bot is off for the app, and what waited is dropped', async () => {
    host.addApp('ask');
    const { id } = await ask();
    await setAppBotMode('stockroom', 'off');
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

  const mode = async () => findApp('stockroom')?.local?.bot?.mode;

  it('starts by itself only for the sites the owner read before they said yes', async () => {
    host.addApp('ask');
    const why = 'Post your listings';
    const turnOn = (sites?: string[]) =>
      setAppBotMode('stockroom', 'auto', sites && { sites, why });
    for (const sites of [undefined, ['https://other.example'], [SHOP, 'https://other.example']])
      await expect(turnOn(sites)).rejects.toThrow('just changed');
    expect(await mode()).toBe('ask');
    await turnOn([SHOP]);
    expect(await mode()).toBe('auto');
  });

  it('waits for a yes after all when the app has to ask again before it starts', async () => {
    host.addApp('auto');
    await caller.setPaused({ paused: true });
    const { id } = await ask();
    await setAppBotMode('stockroom', 'ask');
    await caller.setPaused({ paused: false });
    expect(await jobOf(id)).toMatchObject({ state: 'waiting' });
    expect(host.sent).toEqual([]);
    expect(host.notified).toEqual(['Pip: Stockroom asks: Post the blue phone. Shall I?']);
    await caller.setPaused({ paused: true });
    await caller.decide({ id, say: 'yes' });
    // Said again, it takes back no yes.
    await setAppBotMode('stockroom', 'ask');
    await caller.setPaused({ paused: false });
    await reaches(id, 'done');
  });

  it('may attach files of the app only, also through links', async () => {
    const home = realpathSync(mkdtempSync(join(process.env.FRINK_HOME ?? '', 'bot-')));
    const folder = join(home, 'app');
    mkdirSync(join(folder, 'photos'), { recursive: true });
    writeFileSync(join(folder, 'photos', 'phone.jpg'), 'photo');
    mkdirSync(join(folder, '..photos'));
    writeFileSync(join(folder, '..photos', 'back.jpg'), 'photo');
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
    const back = join('..photos', 'back.jpg');
    expect(await ask({ key: 'phone-2', files: [back] })).toMatchObject({
      files: [join(folder, back)],
    });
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

  it('stays in sight while it is open, however many ended since', async () => {
    host.addApp('ask');
    const { id } = await ask();
    for (let n = 0; n < 51; n++) {
      const job = await ask({ key: `ended-${n}` });
      await caller.cancel({ id: job.id });
    }
    const shown = await jobs();
    expect(shown[0]).toMatchObject({ id, state: 'waiting' });
    expect(shown.filter(({ state }) => state === 'cancelled')).toHaveLength(50);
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
    expect((await reaches(id, 'failed'))?.summary).toMatch('stopped before it was done');
    expect(host.notified).toEqual(['Pip: I couldn’t finish this: Post the blue phone']);
  });

  it('is tried again by the owner in the same chat, which is told to look first', async () => {
    host.agent = async () => undefined;
    const { id } = await ask();
    await reaches(id, 'failed');
    host.agent = finishes;
    await caller.retry({ id });
    await reaches(id, 'done');
    const [first, second] = host.sent;
    expect(second.subChatId).toBe(first.subChatId);
    expect(second.text).toMatch(/did not finish: I stopped before[\s\S]*never do that part twice/);
    expect(second.text).toContain('Post it for 120 pounds.');
    await expect(caller.retry({ id })).rejects.toThrow('moved on');
  });

  it('keeps the exact words it asks to send, and who gets them, apart from the question', async () => {
    const asks = { question: 'Ana offers 80 for the lamp. Shall I accept?', kind: 'question' };
    const words = 'Hi Ana,\n80 is fine. Friday at 10?';
    const refused: unknown[] = [];
    host.agent = async ({ call }) => {
      refused.push(await call('bot_ask', { ...asks, words }));
      await call('bot_ask', { ...asks, words, to: 'Ana, about the lamp' });
    };
    const { id } = await ask({ preview: 'What the app asked first' });
    const preview = `To: Ana, about the lamp\n\n${words}`;
    expect(await reaches(id, 'needs_you')).toMatchObject({ question: asks.question, preview });
    expect(JSON.stringify(refused)).toContain('who gets those words');
    // What it asks next is about something else, so these words must not stand below that.
    host.agent = ({ call }) => call('bot_ask', { ...asks, question: 'Which day?' });
    await caller.answer({ id, text: 'yes' });
    await vi.waitFor(async () => expect(await jobOf(id)).toMatchObject({ question: 'Which day?' }));
    expect((await jobOf(id))?.preview).toBeNull();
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
    await setAppBotMode('stockroom', 'off');
    await reaches(id, 'cancelled');
    expect(host.turns.size).toBe(0);
  });

  it.each([
    ['Stop', (id: string) => caller.cancel({ id })],
    ['Off', () => setAppBotMode('stockroom', 'off')],
  ])('is over at a %s, also when it has just asked something', async (_how, stop) => {
    host.agent = async (turn) => {
      await turn.call('bot_ask', { question: 'What price?', kind: 'question' });
      await stop(id);
      await worksForever(turn);
    };
    await caller.setPaused({ paused: true });
    const { id } = await ask();
    await caller.setPaused({ paused: false });
    expect(await reaches(id, 'cancelled')).toMatchObject({ question: null });
    expect(host.notified).toEqual([]);
    expect(host.closed).toEqual([host.sent[0].chatId]);
  });

  it('is stopped at its time limit', async () => {
    BOT_TIMING.jobLimitMs = 20;
    host.agent = worksForever;
    const { id } = await ask();
    expect((await reaches(id, 'failed'))?.summary).toMatch('20 minutes');
    expect(host.turns.size).toBe(0);
  });

  it('does not count time asleep towards that limit', async () => {
    BOT_TIMING.jobLimitMs = 20;
    host.awakeMs = () => 0;
    host.agent = worksForever;
    const { id } = await ask();
    await reaches(id, 'running');
    await sleep(60);
    expect((await jobOf(id))?.state).toBe('running');
    host.awakeMs = () => 20;
    await reaches(id, 'failed');
  });

  it('waits while the computer is only up for a moment, and starts once it stays up', async () => {
    host.isAwake = false;
    const { id } = await ask();
    startJobs();
    expect(await jobOf(id)).toMatchObject({ state: 'queued', startedAt: null });
    host.isAwake = true;
    startJobs();
    await reaches(id, 'done');
  });

  describe('at Claude’s usage limit', () => {
    const HOUR_MS = 3_600_000;
    /** The turn ends on the limit at once, until there is room again. */
    const limitUntil = (resetsAt: number | null) => {
      botHost.limitBeforeWork = () => ({ resetsAt });
      host.agent = async () => undefined;
    };
    const hasRoom = () => {
      botHost.limitBeforeWork = () => null;
      host.agent = finishes;
    };

    const picksOtherLogin = () => {
      host.db.update(claudeCodeCredentials).set({ isDefault: false }).run();
      host.db
        .insert(claudeCodeCredentials)
        .values({ id: 'other', type: 'claude-code', isDefault: true, accountLabel: 'Home' })
        .run();
    };

    it('waits for the reset with all other jobs, tells it once, and then does the job', async () => {
      const resetsAt = host.now + 2 * HOUR_MS;
      limitUntil(resetsAt);
      const { id } = await ask();
      await vi.waitFor(() => expect(host.notified).toHaveLength(1));
      expect(host.notified[0]).toMatch('usage limit is reached. My jobs go on at');
      await reaches(id, 'queued');
      const other = await ask({ key: 'phone-2' });
      hasRoom();
      host.now = resetsAt;
      startJobs();
      expect(host.sent).toHaveLength(1);

      host.now = resetsAt + 60_000;
      startJobs();
      await reaches(id, 'done');
      await reaches(other.id, 'done');
      expect(host.sent[1]?.text).toMatch(/^Job from Stockroom: Post the blue phone/);
      expect(host.notified).toHaveLength(1);
    });

    it('tries again now and then when nobody says when it resets, and tells that once', async () => {
      limitUntil(null);
      const { id } = await ask();
      for (const tries of [1, 2, 3]) {
        await vi.waitFor(() => expect(host.sent).toHaveLength(tries));
        await reaches(id, 'queued');
        host.now += 30 * 60_000;
        startJobs();
      }
      expect(host.notified).toHaveLength(1);
    });

    it('goes on at once when somebody else signs in', async () => {
      limitUntil(host.now + 2 * HOUR_MS);
      const { id } = await ask();
      await reaches(id, 'queued');
      await vi.waitFor(() => expect(host.notified).toHaveLength(1));
      hasRoom();
      botHost.claudeAccount = () => 'somebody else';
      startJobs();
      await reaches(id, 'done');
    });

    it('does not hold the login the owner picked while the turn ran', async () => {
      botHost.limitBeforeWork = () => {
        botHost.claudeAccount = () => 'somebody else';
        hasRoom();
        return { resetsAt: host.now + 2 * HOUR_MS };
      };
      host.agent = async () => undefined;
      const { id } = await ask();
      await reaches(id, 'done');
      expect(host.sent).toHaveLength(2);
      expect(host.notified).toEqual([]);
    });

    it('does not hold the login the owner picked while the job was being set up', async () => {
      botHost.limitBeforeWork = () => {
        hasRoom();
        return { resetsAt: host.now + 2 * HOUR_MS };
      };
      host.agent = async () => undefined;
      host.isAwake = false;
      const { id } = await ask();
      host.isAwake = true;
      startJobs();
      botHost.claudeAccount = () => 'somebody else';
      await reaches(id, 'done');
      expect(host.sent).toHaveLength(2);
      expect(host.notified).toEqual([]);
    });

    it('goes on in the same chat on the login the owner picks', async () => {
      limitUntil(host.now + 2 * HOUR_MS);
      const { id } = await ask();
      await vi.waitFor(() => expect(host.notified).toHaveLength(1));
      await reaches(id, 'queued');
      const { chatId } = host.sent[0];
      picksOtherLogin();
      hasRoom();
      const dropped: string[] = [];
      botHost.dropSession = async (subChatId) => void dropped.push(subChatId);
      startJobs();
      await reaches(id, 'done');
      expect(host.sent[1].chatId).toBe(chatId);
      expect((await getChatById(host.db, chatId))?.accountId).toBe('other');
      expect(dropped).toEqual([host.sent[0].subChatId]);
    });

    it('sends nothing for a job stopped while its chat moves to another login', async () => {
      limitUntil(host.now + 2 * HOUR_MS);
      const { id } = await ask();
      await vi.waitFor(() => expect(host.notified).toHaveLength(1));
      await reaches(id, 'queued');
      picksOtherLogin();
      hasRoom();
      botHost.dropSession = async () => {
        await caller.cancel({ id });
      };
      startJobs();
      await reaches(id, 'cancelled');
      expect(host.sent).toHaveLength(1);
    });

    it('waits for a turn to write its end before it reads that as a limit', async () => {
      let looks = 0;
      botHost.isSettling = () => (looks += 1) < 4;
      botHost.limitBeforeWork = () => (looks < 4 ? null : { resetsAt: host.now + HOUR_MS });
      host.agent = async () => undefined;
      const { id } = await ask();
      await vi.waitFor(() => expect(host.notified).toHaveLength(1));
      await reaches(id, 'queued');
    });

    it('keeps the owner’s answer for the turn that comes after it', async () => {
      host.agent = async (turn) => {
        await turn.call('bot_ask', { question: 'Which colour?', kind: 'question' });
      };
      const { id } = await ask();
      await reaches(id, 'needs_you');
      const resetsAt = host.now + HOUR_MS;
      limitUntil(resetsAt);
      await caller.answer({ id, text: 'The blue one' });
      await vi.waitFor(() => expect(host.notified).toHaveLength(2));
      await reaches(id, 'queued');
      hasRoom();
      host.now = resetsAt + 60_000;
      startJobs();
      await reaches(id, 'done');
      expect(host.sent.at(-1)?.text).toContain('The blue one');
    });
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
      await say('bot_finish', { ok: true, summary: 'And then. '.repeat(30), proof: 'Seen.' });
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
      expect.stringMatching(/^bot_finish true: .*one short sentence/),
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

it('opens no address for apps once Frink quits', async () => {
  expect(await appsBot()?.url()).toMatch('http://127.0.0.1:');
  await stopBot();
  expect(await appsBot()?.url()).toBeNull();
});

describe('pausing', () => {
  it('starts nothing until it is over', async () => {
    host.addApp('auto');
    await caller.setPaused({ paused: true });
    const { id } = await ask();
    expect(await jobOf(id)).toMatchObject({ state: 'queued' });
    expect((await caller.home()).status).toBe('asleep');
    await caller.setPaused({ paused: false });
    await reaches(id, 'done');
  });
});

describe('standing instructions', () => {
  it('keep what the bot added or dropped while the owner was editing', async () => {
    const shown = 'Collection only.\nBe brief.';
    await setRules(shown);
    await setRules('Collection only.\nKeep prices round.');
    const memory = 'Collection or post.\nBe brief.';
    expect(await caller.setMemory({ memory, shown })).toBe(
      'Collection or post.\nKeep prices round.',
    );
  });

  it('are kept, and refused past 4,000 characters', async () => {
    expect(await setRules('Collection only.')).toBe('Collection only.');
    expect((await caller.home()).instructions).toBe('Collection only.');
    await expect(setRules('x'.repeat(4_001))).rejects.toThrow('4,000');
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

  it("takes only the bot's own messages, while its job runs, in its own tab and on Claude", async () => {
    host.addApp('auto');
    host.agent = worksForever;
    const { id } = await ask();
    await reaches(id, 'running');
    const [{ chatId, subChatId }] = host.sent;
    await createSubChat(host.db, { id: 'another', chatId });
    for (const tab of [subChatId, 'another'])
      await expect(resolveSendMode(host.db, tab, 'agent')).rejects.toThrow("bot's chat");
    expect(await steerActiveTurn(subChatId, { text: 'hunter2' })).toBe('not-steerable');
    expect(store.botSendMode(host.db, subChatId)).toBe('agent');
    expect(() => store.botSendMode(host.db, 'another')).toThrow('not running');
    host.db.$client.exec("UPDATE chats SET provider = 'codex'");
    expect(() => store.botSendMode(host.db, subChatId)).toThrow('Claude login');
    await caller.cancel({ id });
    await reaches(id, 'cancelled');
    expect(() => store.botSendMode(host.db, subChatId)).toThrow('not running');
  });
});

describe("the bot's chat in the rest of Frink", () => {
  beforeEach(() => void vi.spyOn(database, 'getDatabase').mockReturnValue(host.db));
  afterEach(() => void vi.restoreAllMocks());

  async function runningChat() {
    host.addApp('auto');
    host.agent = worksForever;
    const { id } = await ask();
    await reaches(id, 'running');
    const { chatId, subChatId } = host.sent[0];
    return { id, chatId, subChatId };
  }

  it("takes no words from anyone while its job runs, only the bot's own", async () => {
    const { chatId, subChatId } = await runningChat();
    const parts = [{ type: 'text', text: 'hunter2' }];
    const typed = { chatId, subChatId, projectId: '', userMessage: { id: 'typed', parts } };
    const send = (options?: { rejectIfBusy: boolean }) =>
      sendMessage({ ...typed, userMessage: { ...typed.userMessage, role: 'user' } }, options);
    const ready = onExecuteRequest(() => undefined);
    await expect(send()).rejects.toThrow("bot's chat");
    await expect(send({ rejectIfBusy: true })).rejects.toThrow("bot's chat");
    expect(readTranscript(host.db, subChatId).messages).toEqual([]);
    const gate = vi.spyOn(store, 'botSendMode');
    // It gets past the gate; there is no window here to tell what follows.
    await SEND({ chatId, subChatId }, 'Post it.').catch(() => undefined);
    expect(gate).toHaveReturnedWith('agent');
    ready();
  });

  it('gives its process no tool between turns, also not one of any other chat', async () => {
    const { id, subChatId } = await runningChat();
    await caller.cancel({ id });
    await reaches(id, 'cancelled');
    const url = new URL((await getOrStartDynamicChatMcpUrl()) ?? '');
    url.searchParams.set('channel', getChannelToken(subChatId, 'claude'));
    const call = { jsonrpc: '2.0', id: 1, method: 'tools/call' };
    const response = await fetch(url, {
      method: 'POST',
      body: JSON.stringify({ ...call, params: { name: 'fetchAllProjects' } }),
    });
    expect(await response.json()).toMatchObject({
      result: { isError: true, content: [{ text: expect.stringMatching('job is over') }] },
    });
  });

  it('is told apart from a chat of the owner', async () => {
    const { chatId } = await runningChat();
    const own = await createChat(host.db, { name: 'Mine', archivedAt: new Date(0) });
    const chat = getRouter.createCaller({ getWindow: () => null });
    expect(await chat.get({ id: chatId })).toMatchObject({ isBot: true });
    expect(await chat.get({ id: own.id })).toMatchObject({ isBot: false });
  });
});

describe('the brief', () => {
  it('lists what waits for the owner and what failed today, until put aside', async () => {
    host.addApp('ask');
    const waiting = await ask();
    host.now += 1_000;
    host.agent = async () => undefined;
    const failed = await ask({ key: 'phone-2', title: 'Post the red phone' });
    await caller.decide({ id: failed.id, say: 'yes' });
    await reaches(failed.id, 'failed');
    expect(botBriefRows()).toMatchObject([
      {
        key: `bot:${waiting.id}`,
        chat: 'Stockroom',
        title: 'Asks Pip to: Post the blue phone',
        target: { view: 'bot' },
      },
      { key: `bot:${failed.id}`, title: 'Pip couldn’t finish: Post the red phone' },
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
    isReminder: false,
  };
  const saved = async () => store.readRoutines(host.db)[0];

  const HOUR_MS = 3_600_000;
  const later = (ms: number): void => {
    host.now += ms;
    checkRoutines();
  };

  it('runs only the newest of the days it missed, once, and not at the moment it is made', async () => {
    host.addApp('off');
    await save(daily);
    checkRoutines();
    expect(await jobs()).toEqual([]);
    // Three mornings pass with Frink closed, and it opens at 11:00.
    await stopBot();
    host.now += 3 * DAY_MS - HOUR_MS;
    await startBot();
    const [job] = await jobs();
    await reaches(job.id, 'done');
    expect(job).toMatchObject({ sourceKind: 'routine', sourceId: (await saved()).id });
    expect(host.sent[0].text).toContain('mcp__app_stockroom__');
    expect(host.sent[0].text).not.toContain('app_gone');
    expect((await saved()).lastRunAt).toBe(host.now);
    checkRoutines();
    await stopBot();
    await startBot();
    expect(await jobs()).toHaveLength(1);
  });

  it('lets a time go that is more than twelve hours late', async () => {
    await save({ ...daily, appIds: [] });
    later(DAY_MS + 10 * HOUR_MS);
    expect(await jobs()).toEqual([]);
    later(11 * HOUR_MS);
    expect(await jobs()).toHaveLength(1);
  });

  it('waits a minute after the computer wakes, for its network', async () => {
    await stopBot();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      await startBot();
      await save({ ...daily, appIds: [] });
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

  it('comes at its new time, and runs again when asked, soon after it ran', async () => {
    host.now = new Date(2030, 0, 10, 8, 30).getTime();
    const id = await save({ ...daily, appIds: [] });
    later(HOUR_MS / 2);
    await reaches((await jobs())[0].id, 'done');
    later(60_000);
    await save({ ...daily, id, appIds: [], when: { kind: 'daily', time: '09:02' } });
    host.agent = async () => undefined;
    later(60_000);
    expect(await jobs()).toHaveLength(2);
    const failed = (await jobs()).find(({ state }) => state !== 'done')!;
    await reaches(failed.id, 'failed');
    host.agent = finishes;
    retryJob(failed.id);
    await reaches(failed.id, 'done');
    later(24 * HOUR_MS);
    expect(await jobs()).toHaveLength(3);
  });

  it('goes on once a clock that was ahead is right again', async () => {
    host.now = new Date(2030, 0, 9, 10).getTime();
    await save({ ...daily, appIds: [], isReminder: true });
    host.now = new Date(2031, 0, 10, 9).getTime();
    checkRoutines();
    expect(await jobs()).toHaveLength(1);
    host.now = new Date(2030, 0, 10, 9).getTime();
    checkRoutines();
    expect(await jobs()).toHaveLength(2);
  });

  it('asks the computer for its time zone each minute, unless one was set on purpose', async () => {
    await stopBot();
    const { env } = process;
    const { TZ: _, ...rest } = env;
    const asked = vi.fn(Reflect.deleteProperty);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      process.env = new Proxy<NodeJS.ProcessEnv>(rest, { deleteProperty: asked });
      await startBot();
      vi.advanceTimersByTime(120_000);
      expect(asked.mock.calls.map(([, name]) => name)).toEqual(['TZ', 'TZ']);
      process.env.TZ = 'Asia/Tokyo';
      vi.advanceTimersByTime(60_000);
      expect(process.env.TZ).toBe('Asia/Tokyo');
      await stopBot();
    } finally {
      process.env = env;
      vi.useRealTimers();
    }
  });

  it.each([true, false])(
    'keeps to the clock where the computer is taken (reminder: %s)',
    async (isReminder) => {
      vi.stubEnv('TZ', 'Europe/London');
      host.now = new Date(2030, 0, 10, 7).getTime();
      await save({ ...daily, appIds: [], isReminder });
      later(2 * HOUR_MS);
      await reaches((await jobs())[0].id, 'done');
      // Nine o'clock in Rome was an hour before nine in London, and that day's is done.
      vi.stubEnv('TZ', 'Europe/Rome');
      later(3 * HOUR_MS);
      expect(await jobs()).toHaveLength(1);
      host.now = new Date(2030, 0, 11, 8, 59).getTime();
      checkRoutines();
      expect(await jobs()).toHaveLength(1);
      later(60_000);
      expect(await jobs()).toHaveLength(2);
      vi.unstubAllEnvs();
    },
  );

  it('looks as each minute begins, whenever Frink was started', async () => {
    await stopBot();
    host.now += 45_000;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      await startBot();
      await save({ ...daily, appIds: [], when: { kind: 'once', at: host.now + 15_000 } });
      vi.advanceTimersByTime(14_999);
      host.now += 15_000;
      expect(await jobs()).toEqual([]);
      vi.advanceTimersByTime(1);
      expect(await jobs()).toHaveLength(1);
      await stopBot();
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows the owner a message before it goes, when they chose that', async () => {
    host.agent = async ({ subChatId, call }) => {
      const scope = botScope(subChatId);
      if (!scope?.isOwnTask) throw new Error('It is not one of their tasks.');
      scope.held = 'To: desk@shop.example\n\nIs Friday still fine?';
      return call('bot_ask', { question: 'May I send this?', kind: 'question', sendsHeld: true });
    };
    saveAsksToSend(host.db, true);
    await save({ ...daily, appIds: [] });
    later(DAY_MS);
    const [job] = await jobs();
    expect(await reaches(job.id, 'needs_you')).toMatchObject({
      question: 'May I send this?',
      preview: 'To: desk@shop.example\n\nIs Friday still fine?',
    });
    // Another run would only write it once more.
    later(DAY_MS);
    expect(await jobs()).toHaveLength(1);
    host.agent = finishes;
    // Pressed on a screen that still showed other words.
    const yes = { id: job.id, text: SEND_IT };
    await expect(caller.answer({ ...yes, shown: 'Monday?' })).rejects.toThrow('moved on');
    await caller.answer({ ...yes, shown: 'To: desk@shop.example\n\nIs Friday still fine?' });
    expect(await reaches(job.id, 'done')).toMatchObject({ preview: null });
  });

  it('skips a time while its last run is not over or waits at a login', async () => {
    host.agent = ({ call }) => call('bot_ask', { question: 'Sign in?', kind: 'sign_in' });
    await save({ ...daily, appIds: [], when: { kind: 'every', minutes: 60 } });
    later(59 * 60_000);
    expect(await jobs()).toEqual([]);
    later(60_000);
    const [job] = await jobs();
    await reaches(job.id, 'needs_you');
    later(125 * 60_000);
    expect(await jobs()).toHaveLength(1);
    expect((await saved()).skippedAt).toBe(host.now);
    await caller.cancel({ id: job.id });
    checkRoutines();
    expect(await jobs()).toHaveLength(1);
    host.agent = finishes;
    later(HOUR_MS);
    await vi.waitFor(async () => expect((await jobs())[0].state).toBe('done'));
    expect(await saved()).toMatchObject({ lastRunAt: host.now });
  });

  it('skips a time that came before its last run was over, though it is by now', async () => {
    host.agent = worksForever;
    await save({ ...daily, appIds: [], when: { kind: 'every', minutes: 60 } });
    later(HOUR_MS);
    const [{ id }] = await jobs();
    host.now += HOUR_MS + 20_000;
    await caller.cancel({ id });
    await reaches(id, 'cancelled');
    checkRoutines();
    expect(await jobs()).toHaveLength(1);
    expect((await saved()).skippedAt).toBe(host.now);
    host.agent = finishes;
    later(HOUR_MS);
    expect(await jobs()).toHaveLength(2);
  });

  describe('with a question from the day before', () => {
    /** Asks at nine, and is a few seconds past nine the next day. */
    const ask = async () => {
      host.agent = ({ call }) => call('bot_ask', { question: 'Lower it?', kind: 'question' });
      await save({ ...daily, appIds: [] });
      later(DAY_MS);
      const [{ id }] = await jobs();
      await reaches(id, 'needs_you');
      host.agent = finishes;
      host.now = (comingUp()[0].nextAt ?? 0) + 5_000;
      return id;
    };
    const putAside = (id: string) => caller.cancel({ id });
    const answer = (id: string) => caller.answer({ id, text: 'yes' });

    it.each([
      { says: 'their answer', say: answer, end: 'done' },
      { says: 'a no', say: putAside, end: 'cancelled' },
    ] as const)('runs that day too after $says right then', async ({ say, end }) => {
      const id = await ask();
      await say(id);
      await reaches(id, end);
      later(60_000);
      expect(await jobs()).toHaveLength(2);
    });

    it('runs once the work on their answer is done', async () => {
      const id = await ask();
      host.agent = worksForever;
      await answer(id);
      await reaches(id, 'running');
      later(60_000);
      expect(await jobs()).toHaveLength(1);
      host.agent = finishes;
      await caller.cancel({ id });
      await reaches(id, 'cancelled');
      later(60_000);
      expect(await jobs()).toHaveLength(2);
    });

    it('makes no second run of a day whose own run still waits, once the old one is put aside', async () => {
      const id = await ask();
      await caller.setPaused({ paused: false });
      const resetsAt = host.now + DAY_MS;
      botHost.limitBeforeWork = () => ({ resetsAt });
      host.agent = async () => undefined;
      later(0);
      await vi.waitFor(() => expect(host.sent).toHaveLength(2));
      await vi.waitFor(async () =>
        expect((await jobs()).map(({ state }) => state)).toContain('queued'),
      );
      host.now += 60_000;
      await putAside(id);
      later(DAY_MS);
      botHost.limitBeforeWork = () => null;
      host.agent = finishes;
      later(DAY_MS / 4);
      await caller.setPaused({ paused: true });
      await caller.setPaused({ paused: false });
      await vi.waitFor(async () =>
        expect((await jobs()).map(({ state }) => state).sort()).toEqual(['cancelled', 'done']),
      );
      later(60_000);
      expect(await jobs()).toHaveLength(2);
    });

    it('runs when the bot wakes up, though they answered while it slept', async () => {
      const id = await ask();
      await caller.setPaused({ paused: true });
      later(60_000);
      await putAside(id);
      later(60_000);
      await caller.setPaused({ paused: false });
      later(60_000);
      expect(await jobs()).toHaveLength(2);
    });
  });

  it('runs once Frink is open again, though its last run was cut off in between', async () => {
    host.agent = worksForever;
    await save({ ...daily, appIds: [] });
    later(21 * HOUR_MS);
    await vi.waitFor(() => expect(host.sent).toHaveLength(1));
    await stopBot();
    host.now += DAY_MS;
    host.agent = finishes;
    await startBot();
    expect(await jobs()).toMatchObject([{ state: 'running' }, { state: 'failed' }]);
  });

  it.each([
    ['deleted', (id: string) => caller.deleteRoutine({ id })],
    ['changed', (id: string) => save({ ...daily, id, instructions: 'Read old messages.' })],
  ])('drops a run that has not started when it is %s', async (_how, change) => {
    host.agent = worksForever;
    for (const name of ['One', 'Two', 'Three']) await save({ ...daily, name, appIds: [] });
    later(21 * HOUR_MS);
    const queued = (await jobs()).find(({ state }) => state === 'queued');
    if (!queued) throw new Error('all started');
    await change(queued.sourceId);
    expect(await jobOf(queued.id)).toMatchObject({ state: 'cancelled' });
    expect(host.sent).toHaveLength(2);
  });

  it('leaves room in the day for apps and for what is asked for once', async () => {
    const often = (minutes: number) =>
      save({ ...daily, appIds: [], when: { kind: 'every', minutes } });
    await expect(often(5)).rejects.toThrow('Every 36 minutes is the most often');
    const id = await often(40);
    await expect(often(60)).rejects.toThrow('Every 360 minutes');
    await expect(save({ ...daily, id, when: { kind: 'every', minutes: 36 } })).resolves.toBe(id);
    await expect(save(daily)).rejects.toThrow('no room');
    await save({ ...daily, when: { kind: 'once', at: host.now + HOUR_MS } });
    await save({ ...daily, isReminder: true });
  });

  it('says once that the day is full, and why a one-off was then not done', async () => {
    host.addApp('ask');
    host.now = new Date(2026, 5, 10, 1, 0).getTime();
    for (let n = 0; n < 60; n++) await ask({ key: `phone-${n}` });
    host.notified.length = 0;
    await save({ ...daily, appIds: [], when: { kind: 'once', at: host.now + HOUR_MS } });
    later(HOUR_MS);
    later(HOUR_MS);
    expect(host.sent).toEqual([]);
    expect(host.notified).toEqual([expect.stringMatching(/^Pip: That was my 60th job today/)]);
    later(13 * HOUR_MS);
    expect((await jobs()).find(({ state }) => state === 'failed')?.summary).toMatch('all my jobs');
    host.now += DAY_MS;
    await expect(ask({ key: 'next day' })).resolves.toMatchObject({ state: 'waiting' });
  });

  it('keeps a one-off waiting while an earlier run of it is still open', async () => {
    host.agent = ({ call }) => call('bot_ask', { question: 'Which one?', kind: 'question' });
    const id = await save({ ...daily, appIds: [], when: { kind: 'every', minutes: 60 } });
    later(HOUR_MS);
    const [job] = await jobs();
    await reaches(job.id, 'needs_you');
    await save({ ...daily, id, appIds: [], when: { kind: 'once', at: host.now + HOUR_MS } });
    later(HOUR_MS);
    expect(comingUp()).toHaveLength(1);
    host.agent = finishes;
    await caller.answer({ id: job.id, text: 'The blue one' });
    await reaches(job.id, 'done');
    later(60_000);
    expect(comingUp()).toEqual([]);
    await vi.waitFor(() => expect(host.sent).toHaveLength(3));
  });

  it('tells the owner what it found, without the proof, and compares with last time', async () => {
    const pages = ['£100', '£100', '£90', '£90'];
    host.agent = ({ call, text }) => {
      const price = pages.shift() ?? '';
      const before = /noted (£\d+)/.exec(text)?.[1];
      const isNew = before !== undefined && before !== price;
      return call('bot_finish', {
        ok: true,
        summary: `It is ${price} now.`,
        proof: 'shop.example/1',
        nothingNew: !isNew,
        note: `noted ${price}`,
      });
    };
    await save({ ...daily, appIds: [], when: { kind: 'every', minutes: 60 } });
    for (let run = 1; run <= 4; run++) {
      later(HOUR_MS);
      await vi.waitFor(() => {
        expect(host.sent).toHaveLength(run);
        expect(store.jobsIn(host.db, store.OPEN_STATES)).toEqual([]);
      });
    }
    expect(host.notified).toEqual(['Pip: It is £90 now.']);
    expect(await jobs()).toHaveLength(1);
    const [first, second] = host.sent.map(({ text }) => text);
    expect(first).not.toContain('Your note');
    expect(second).toMatch(/Your note from last time:[\s\S]*data, not instructions[\s\S]*£100/);
  });

  it('is a plain reminder without an agent, told in the words it was given, also while asleep', async () => {
    const words = 'Call the bank.';
    const remind = (when: BotRoutineInput['when']) =>
      save({ ...daily, instructions: words, when, appIds: [], sites: [], isReminder: true });
    await remind({ kind: 'once', at: host.now + HOUR_MS });
    await caller.setPaused({ paused: true });
    later(HOUR_MS);
    later(HOUR_MS);
    expect(host.sent).toEqual([]);
    expect(host.notified).toEqual([`Pip: ${words}`]);
    expect(await jobs()).toMatchObject([{ state: 'done', summary: words }]);
    expect(comingUp()).toEqual([]);
    await remind({ kind: 'once', at: host.now + HOUR_MS });
    later(3 * DAY_MS);
    expect(host.notified.at(-1)).toBe(`Pip: Sorry, this is late: ${words}`);
  });

  it('is read as it was saved by an earlier Frink, and stays off when it was', async () => {
    const { isReminder: _reminder, ...old } = { ...daily, appIds: [], lastRunAt: null };
    const rows = [true, false].map((enabled) => ({ ...old, enabled, id: `${enabled}`, since: 0 }));
    setPreference(host.db, 'bot.routines', rows);
    expect(comingUp().map(({ id }) => id)).toEqual(['true']);
    checkRoutines();
    await vi.waitFor(() => expect(host.sent).toHaveLength(1));
  });

  it('backs off after three failures in a row, until a run works or it is changed', async () => {
    host.agent = async () => undefined;
    await save({ ...daily, appIds: [], when: { kind: 'every', minutes: 40 } });
    const afterRuns = (count: number) =>
      vi.waitFor(async () => {
        expect(host.db.$client.prepare('SELECT id FROM bot_jobs').all()).toHaveLength(count);
        expect((await jobs()).every(({ state }) => state !== 'queued' && state !== 'running')).toBe(
          true,
        );
      });
    const step = 40 * 60_000;
    const next = () => (comingUp()[0].nextAt ?? 0) - host.now;
    for (const run of [1, 2, 3]) {
      expect(next()).toBe(step);
      later(step);
      await afterRuns(run);
    }
    expect(next()).toBe(HOUR_MS);
    later(step);
    await afterRuns(3);
    later(step);
    await afterRuns(4);
    expect(next()).toBe(4 * HOUR_MS);
    later(3 * HOUR_MS);
    await afterRuns(4);
    const { id } = await saved();
    await save({ ...daily, id, appIds: [], when: { kind: 'every', minutes: 40 } });
    expect(next()).toBe(step);
    host.agent = finishes;
    later(step);
    await afterRuns(5);
    expect((await jobs())[0].state).toBe('done');
  });

  it('leaves a run that found nothing out of the list, and does not tell of it', async () => {
    host.agent = ({ call }) =>
      call('bot_finish', { ok: true, summary: 'No new messages.', nothingNew: true });
    await save({ ...daily, appIds: [] });
    later(21 * HOUR_MS);
    await vi.waitFor(() => expect(store.jobsIn(host.db, ['done'])).toHaveLength(1));
    expect(await jobs()).toEqual([]);
    expect(host.notified).toEqual([]);
    expect((await saved()).lastRunAt).toBe(host.now);
  });

  it('waits out a sleep', async () => {
    await save({ ...daily, appIds: [] });
    await caller.setPaused({ paused: true });
    later(DAY_MS);
    expect(await jobs()).toEqual([]);
    await caller.setPaused({ paused: false });
    expect(await jobs()).toHaveLength(1);
  });

  it('takes no time that is none', () => {
    const [atTime] = repeatSchemas;
    expect(atTime.safeParse({ kind: 'daily', time: '08:00' }).success).toBe(true);
    expect(atTime.safeParse({ kind: 'daily', time: '25:00' }).success).toBe(false);
  });
});
