import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startBot, stopBot } from '..';
import { setAppBotMode } from '../../apps';
import { deleteApp, findApp, saveApp } from '../../apps/installed';
import { appsChanged, resetAppRunnerForTests } from '../../apps/runner';
import type { PageRead } from '../../browser';
import { BotRefusal } from '../requests';
import { savePaused } from '../store';
import { TestHost } from '../test-host';
import { endReads, lastReadAt, readForApp, resetReadsForTests } from '.';

const SITE = 'https://www.example.com';
const HOUR_MS = 3_600_000;

let host: TestHost;

function addApp(id = 'stockroom'): void {
  host.addApp('ask', id);
  const app = findApp(id);
  if (!app?.local?.bot) throw new Error('not added');
  const bot = { ...app.local.bot, sites: [], reads: [SITE] };
  saveApp({ ...app, local: { ...app.local, bot } });
}

const read = (id = 'stockroom', url = `${SITE}/new`, gone = new AbortController().signal) =>
  readForApp(id, { url, script: '1', timeoutMs: 30_000, keep: false }, gone);
const readKept = (url = `${SITE}/inbox`, gone = new AbortController().signal) =>
  readForApp('stockroom', { url, script: '1', timeoutMs: 30_000, keep: true }, gone);
/** Whether each page an app kept is still open. */
const open = () => host.keptPages.map(({ isOpen }) => isOpen);

/** What the app is told instead of a page. */
async function refusal(reading: Promise<object>) {
  const error = await reading.then(
    () => null,
    (reason) => reason,
  );
  if (!(error instanceof BotRefusal)) throw error ?? new Error('It was not refused');
  const { status, message, more } = error;
  return { status, message, ...more };
}

/** Pages that stay open until the read is ended from outside, or the returned function is called. */
function holdPages() {
  const signals: AbortSignal[] = [];
  const ends: Array<() => void> = [];
  host.reader = ({ url, signal }) =>
    new Promise((resolve, reject) => {
      signals.push(signal);
      signal.addEventListener('abort', () => reject(signal.reason));
      ends.push(() => resolve({ end: 'read', url, json: '1' }));
    });
  return { signals, letGo: () => ends.forEach((end) => end()) };
}

beforeEach(async () => {
  host = new TestHost();
  addApp();
  await startBot();
});

afterEach(async () => {
  await stopBot();
  resetAppRunnerForTests();
  resetReadsForTests();
});

describe('what an app is told', () => {
  it('is what its script found, or that the page was left', async () => {
    host.reader = async ({ sites }) => ({
      end: 'read',
      url: `${SITE}/a`,
      json: JSON.stringify(sites),
    });
    expect(await read()).toEqual({ url: `${SITE}/a`, result: [SITE] });
    host.now += 3_000;
    host.reader = async () => ({ end: 'left', url: 'https://login.example.net/' });
    expect(await read()).toEqual({ url: 'https://login.example.net/', left: true });
  });

  it.each([
    ['script', 422],
    ['load', 502],
    ['time', 504],
  ] as const)('is why, when the %s failed', async (at, status) => {
    const failed: PageRead = { end: 'failed', at, why: 'Error: boom' };
    host.reader = async () => failed;
    expect(await refusal(read())).toMatchObject({ status, message: 'Error: boom' });
  });
});

describe('a page that moved on while it was read', () => {
  it('is told with where it went', async () => {
    const failed: PageRead = { end: 'failed', at: 'script', why: 'It moved', url: `${SITE}/check` };
    host.reader = async () => failed;
    const { url } = failed;
    expect(await refusal(read())).toEqual({ status: 422, message: 'It moved', url });
  });
});

describe('what an app may read', () => {
  it('is only the sites the owner allowed, exactly', async () => {
    const reader = vi.spyOn(host, 'reader');
    const others = ['https://example.com/', 'http://www.example.com/', `${SITE}:8443/`];
    for (const url of [...others, 'https://www.example.com.evil.example/']) {
      expect((await refusal(read('stockroom', url))).status).toBe(403);
    }
    host.addApp('auto', 'diary');
    expect(await refusal(read('diary'))).toMatchObject({
      status: 403,
      message: expect.stringMatching('no "reads"'),
    });
    expect(reader).not.toHaveBeenCalled();
  });

  it('is nothing once the owner turned it off, which also ends a read that is on', async () => {
    const { signals } = holdPages();
    const reading = refusal(read());
    await setAppBotMode('stockroom', 'off');
    const off = { status: 403, message: 'The owner turned the bot off for this app.' };
    expect(await reading).toMatchObject(off);
    expect(signals[0].aborted).toBe(true);
    host.now += 3_000;
    expect(await refusal(read())).toMatchObject(off);
    await setAppBotMode('stockroom', 'ask');
    host.reader = async ({ url }) => ({ end: 'read', url, json: '1' });
    expect(await read()).toMatchObject({ result: 1 });
  });

  it('stays the same while the bot is asleep', async () => {
    savePaused(host.db, true);
    expect(await read()).toMatchObject({ result: [] });
  });
});

describe('the pace', () => {
  it('is three seconds from the end of a read, however it ended', async () => {
    const { letGo } = holdPages();
    const reading = read();
    host.now += 10_000;
    letGo();
    await reading;
    host.now += 1_000;
    expect(await refusal(read())).toMatchObject({ status: 429, retryAfterMs: 2_000 });
    host.now += 2_000;
    host.reader = async () => ({ end: 'failed', at: 'load', why: 'x' });
    expect((await refusal(read())).status).toBe(502);
    expect(await refusal(read())).toMatchObject({ status: 429, retryAfterMs: 3_000 });
    expect(lastReadAt('stockroom')).toBe(host.now);
  });

  it('is at most 200 an hour, and refusals do not count', async () => {
    const began = host.now;
    for (let n = 0; n < 200; n++) {
      await read();
      expect((await refusal(read())).status).toBe(429);
      host.now += 3_000;
    }
    const retryAfterMs = began + HOUR_MS - host.now;
    expect(await refusal(read())).toMatchObject({ status: 429, retryAfterMs });
    host.now += retryAfterMs;
    await read();
    host.now += 3_000;
    // The second of that hour is now an hour old too.
    await read();
  });

  it('is not held up by a clock that was set back', async () => {
    await read();
    host.now -= 24 * HOUR_MS;
    await read();
  });

  it('is one read at a time for an app, and two in all', async () => {
    for (const id of ['diary', 'garden']) addApp(id);
    const { letGo } = holdPages();
    const first = read();
    expect((await refusal(read())).status).toBe(409);
    const second = read('diary');
    expect(await refusal(read('garden'))).toMatchObject({ status: 429, retryAfterMs: 3_000 });
    letGo();
    await Promise.all([first, second]);
    host.reader = async ({ url }) => ({ end: 'read', url, json: '1' });
    expect(await read('garden')).toMatchObject({ result: 1 });
  });
});

describe('a read that is on', () => {
  it.each([
    ['the computer goes to sleep', () => host.sleep(), 502],
    ['the app is removed', () => (deleteApp('stockroom'), appsChanged()), 403],
    ['Frink quits', () => void stopBot(), 502],
  ])('ends when %s', async (_when, act, status) => {
    const { signals } = holdPages();
    const reading = refusal(read());
    act();
    expect((await reading).status).toBe(status);
    expect(signals[0].aborted).toBe(true);
  });

  it('ends when the app does not wait for it, and leaves the reads of others alone', async () => {
    addApp('diary');
    const { signals, letGo } = holdPages();
    const gone = new AbortController();
    const dropped = read('stockroom', `${SITE}/new`, gone.signal);
    const other = read('diary');
    gone.abort(new Error('hung up'));
    await expect(dropped).rejects.toThrow('hung up');
    appsChanged();
    expect(signals.map(({ aborted }) => aborted)).toEqual([true, false]);
    letGo();
    expect(await other).toMatchObject({ result: 1 });
    endReads('Nothing is on, so nothing ends.');
  });
});

describe('a page an app keeps open', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('is opened once however often it is read, and only that counts as a page', async () => {
    expect(await readKept()).toEqual({ url: `${SITE}/inbox`, result: [], kept: true });
    for (let n = 0; n < 300; n++) await readKept();
    expect(open()).toEqual([true]);
    for (let n = 0; n < 199; n++) {
      host.now += 3_000;
      await read();
    }
    host.now += 3_000;
    expect((await refusal(read())).status).toBe(429);
    await readKept();
    expect(lastReadAt('stockroom')).toBe(host.now);
  });

  it('leaves the app free to read other pages meanwhile, but not that one', async () => {
    const { letGo } = holdPages();
    const waiting = readKept();
    host.now += 3_000;
    const other = read();
    expect((await refusal(readKept())).status).toBe(409);
    letGo();
    expect(await Promise.all([waiting, other])).toMatchObject([{ result: 1 }, { result: 1 }]);
  });

  it('is one: another address takes its place, at the pace of any page', async () => {
    await readKept();
    host.now += 1_000;
    const early = await refusal(readKept(`${SITE}/orders`));
    expect(early).toMatchObject({ status: 429, retryAfterMs: 2_000 });
    expect(open()).toEqual([true]);
    host.now += 2_000;
    await readKept(`${SITE}/orders`);
    expect(open()).toEqual([false, true]);
  });

  it('closes when its app has not read it for a minute', async () => {
    vi.useFakeTimers();
    await readKept();
    vi.advanceTimersByTime(59_000);
    await readKept();
    vi.advanceTimersByTime(59_000);
    expect(open()).toEqual([true]);
    vi.advanceTimersByTime(1_000);
    expect(open()).toEqual([false]);
    // The owner still sees when that was
    expect(lastReadAt('stockroom')).toBe(host.now);
  });

  it('is opened anew once it closed itself', async () => {
    await readKept();
    host.keptPages[0].isOpen = false;
    host.now += 3_000;
    expect(await readKept()).toMatchObject({ kept: true });
    expect(open()).toEqual([false, true]);
  });

  it('is opened anew after six hours', async () => {
    await readKept();
    host.now += 6 * HOUR_MS;
    await readKept();
    expect(open()).toEqual([false, true]);
  });

  it.each<[string, PageRead]>([
    ['went to another site', { end: 'left', url: 'https://login.example.net/' }],
    ['failed', { end: 'failed', at: 'script', why: 'Error: boom' }],
    ['gave no JSON', { end: 'read', url: `${SITE}/inbox`, json: 'not JSON' }],
  ])('closes when it %s', async (_how, read) => {
    host.reader = async () => read;
    await readKept().catch(() => undefined);
    expect(open()).toEqual([false]);
  });

  it.each([
    ['the owner turns the app off', () => setAppBotMode('stockroom', 'off')],
    ['the computer goes to sleep', () => host.sleep()],
    ['the app is removed', () => (deleteApp('stockroom'), appsChanged())],
    ['Frink quits', () => stopBot()],
  ])('closes when %s, whether or not it is being read', async (_when, act) => {
    await readKept();
    await act();
    expect(open()).toEqual([false]);
  });

  it('closes when the app does not wait for its answer', async () => {
    holdPages();
    const gone = new AbortController();
    const dropped = readKept(undefined, gone.signal);
    gone.abort(new Error('hung up'));
    await expect(dropped).rejects.toThrow('hung up');
    expect(open()).toEqual([false]);
  });
});
