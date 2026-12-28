import { existsSync, mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { EncodableImage } from '../../chat-artifacts';
import { resetAppRunnerForTests } from '../../apps/runner';
import { removeSubChatArtifacts } from '../../chat-artifacts/store';
import { botRouter } from '../../trpc/routers/bot';
import { startBot, stopBot } from '..';
import { requestJob } from '../requests';
import { BOT_TIMING } from '../runner';
import { resetBotScopesForTests } from '../scope';
import { finishes, SHOP, TestHost } from '../test-host';
import { homeHost } from './host';

const caller = botRouter.createCaller({ getWindow: () => null });

let host: TestHost;

beforeEach(async () => {
  host = new TestHost();
  host.shots = mkdtempSync(join(tmpdir(), 'bot-proof-'));
  host.addApp('auto');
  Object.assign(BOT_TIMING, { pollMs: 1 });
  await startBot();
});

afterEach(async () => {
  await stopBot();
  resetAppRunnerForTests();
  resetBotScopesForTests();
});

function image(width = 2_560, height = 1_600): EncodableImage {
  const self: EncodableImage = {
    getSize: () => ({ width, height }),
    resize: (size) => image(size.width, size.height),
    crop: () => self,
    toJPEG: () => Buffer.from(`${width}x${height}`),
    toPNG: () => Buffer.from('png'),
  };
  return self;
}

type Page = NonNullable<ReturnType<typeof homeHost.page>>;

function showPage(page: Partial<Page> = {}) {
  const capture = vi.fn(async () => image());
  const url = () => `${SHOP}/listing/1`;
  homeHost.page = () => ({ url, asksSecret: async () => false, capture, ...page });
  return capture;
}

/** Runs one job to its end and gives its item. */
async function runJob(state = 'done') {
  await requestJob('stockroom', {
    key: 'phone-1',
    title: 'Post the blue phone',
    instructions: 'Post it.',
    tools: [],
    sites: [SHOP],
    files: [],
  });
  return vi.waitFor(async () => {
    const [item] = (await caller.home()).items;
    expect(item.state).toBe(state);
    return item;
  });
}

it('keeps one small picture of the page a job ended on, which goes with its chat', async () => {
  showPage();
  const { picture, subChatId } = await runJob();
  const folder = join(host.shots, subChatId ?? '');
  const [name, ...more] = readdirSync(folder);
  expect(more).toEqual([]);
  expect(picture).toBe(`frink-attachment://bot/shot/${subChatId}/${name}`);
  expect(readFileSync(join(folder, name), 'utf8')).toBe('1280x800');
  await removeSubChatArtifacts([subChatId ?? ''], host.shots);
  expect(existsSync(folder)).toBe(false);
});

it.each([
  ['shows a field for a secret', { asksSecret: async () => true }],
  ['is a sign-in page', { url: () => 'https://accounts.shop.example/' }],
  ['is a sign-in page by its path', { url: () => `${SHOP}/users/sign_in?next=1` }],
  ['checks who somebody is', { url: () => `${SHOP}/checkpoint/1` }],
  ['is empty', { url: () => '' }],
])('takes no picture of a page that %s', async (_, page) => {
  const capture = showPage(page);
  expect((await runJob()).picture).toBeNull();
  expect(capture).not.toHaveBeenCalled();
});

it('drops the picture when a sign-in came up while it was taken', async () => {
  let url = `${SHOP}/listing/1`;
  const capture = async () => {
    url = `${SHOP}/login`;
    return image();
  };
  showPage({ url: () => url, capture });
  expect((await runJob()).picture).toBeNull();
});

it('is as done without a picture', async () => {
  showPage({ capture: () => Promise.reject(new Error('The page is gone.')) });
  expect(await runJob()).toMatchObject({ picture: null, summary: 'Posted it.' });
});

it('keeps none of a job that did not work, or had nothing to do', async () => {
  const capture = showPage();
  host.agent = ({ call }) => call('bot_finish', { ok: false, summary: 'It was gone.' });
  await runJob('failed');
  host.agent = finishes;
  expect(capture).not.toHaveBeenCalled();
});
