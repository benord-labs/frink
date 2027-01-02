import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isLongAsk } from '../../../../../shared/lib/bot/queue';
import type { BotItem } from '../../../../../shared/types/bot';
import type { MobileRequest, MobileResponses } from '../../../../../shared/types/remote/mobile';
import type { MobileBotHome } from '../../../../../shared/types/remote/mobile-bot';
import { findApp, saveApp } from '../../../apps/installed';
import { resetAppRunnerForTests } from '../../../apps/runner';
import { setPaused, startBot, stopBot } from '../../../bot';
import { setHomeTools } from '../../../bot/home/registry';
import { holdForLimit } from '../../../bot/limit';
import { tellNews } from '../../../bot/news';
import { saveRoutine } from '../../../bot/routines';
import { type JobRequest, requestJob } from '../../../bot/requests';
import { BOT_TIMING } from '../../../bot/runner';
import { resetBotScopesForTests } from '../../../bot/scope';
import { finishes, SHOP, TestHost, worksForever } from '../../../bot/test-host';
import * as database from '../../../db';
import { createSubChat } from '../../../db/repos/sub-chats';
import * as schema from '../../../db/schema';
import { executeMobileRequest } from '../api';
import { frinkHost } from '../read';

const DEFAULT_TIMING = { ...BOT_TIMING };
let host: TestHost;

beforeEach(async () => {
  host = new TestHost();
  vi.spyOn(database, 'getDatabase').mockImplementation(() => host.db);
  vi.spyOn(frinkHost, 'version').mockReturnValue('9.9.9');
  vi.spyOn(frinkHost, 'battery').mockResolvedValue(null);
  Object.assign(BOT_TIMING, DEFAULT_TIMING, { pollMs: 1 });
  await startBot();
  host.addApp('ask');
});

afterEach(async () => {
  await stopBot();
  for (const turn of host.turns.values()) turn.abort();
  setHomeTools(null);
  resetAppRunnerForTests();
  resetBotScopesForTests();
  vi.restoreAllMocks();
});

const ask = (request: Partial<JobRequest> = {}) =>
  requestJob('stockroom', {
    key: 'phone-1',
    title: 'Post the blue phone',
    says: 'you bought a blue phone',
    preview: 'Blue phone, 128 GB.\n\nWorks fine.',
    instructions: 'Post it for 120 pounds.',
    tools: [],
    sites: [SHOP],
    files: [],
    ...request,
  });

/** As the phone asks, through the one place every request of it goes. */
const phone = async <T extends MobileRequest>(request: T) =>
  // SAFETY: each request type has its own answer.
  (await executeMobileRequest(request)) as MobileResponses[T['type']];
const home = (): Promise<MobileBotHome> => phone({ type: 'botHome' });
const itemOf = async (id: string) => (await home()).items.find((item) => item.id === id);
const reaches = (id: string, state: BotItem['state']) =>
  vi.waitFor(async () => {
    const item = await itemOf(id);
    expect(item?.state).toBe(state);
    return item;
  });
const shown = { sites: [SHOP], why: 'Post your listings' };

describe('what is coming up, on the phone', () => {
  it('has a title and a time, and goes when the owner removes it there', async () => {
    const at = host.now + 3_600_000;
    const task = { sites: [], appIds: [], isReminder: true };
    saveRoutine({
      ...task,
      name: 'Water the plants',
      instructions: 'Water them.',
      when: { kind: 'once', at },
    });
    saveRoutine({
      ...task,
      name: 'Look for a lamp',
      instructions: 'Look.',
      isReminder: false,
      when: { kind: 'every', minutes: 60 },
    });
    const { comingUp } = await home();
    expect(comingUp).toHaveLength(2);
    expect(comingUp).toContainEqual({
      id: expect.any(String),
      title: 'Water the plants',
      nextAt: at,
      isOwn: false,
      isWatching: false,
    });
    expect(comingUp).toContainEqual(
      expect.objectContaining({ title: 'Look for a lamp', isWatching: true }),
    );
    const plants = comingUp!.find(({ title }) => title === 'Water the plants')!;
    expect(await phone({ type: 'botRemoveTask', id: plants.id })).toEqual({ ok: true });
    expect((await home()).comingUp).toMatchObject([{ title: 'Look for a lamp' }]);
  });
});

describe('the bot on the phone', () => {
  it('is in the overview before it was ever opened, and opens from the phone', async () => {
    const before = (await phone({ type: 'overview' })).bot;
    expect(before).toMatchObject({ chatId: null, status: 'idle', lastLine: null });
    const { chatId, subChatId } = await home();
    expect((await phone({ type: 'overview' })).bot?.chatId).toBe(chatId);
    const detail = await phone({ type: 'chat', id: chatId });
    // The chat says whose it is, as a phone can have it before the overview.
    expect(detail).toMatchObject({ subChatId, messages: [], bot: before?.profile });
  });

  it('shows what an app asks, word for word, and what always would allow', async () => {
    const { id } = await ask();
    const item = await itemOf(id);
    expect(item).toMatchObject({
      app: { id: 'stockroom', name: 'Stockroom' },
      title: 'Post the blue phone',
      says: 'you bought a blue phone',
      preview: 'Blue phone, 128 GB.\n\nWorks fine.',
      ask: 'permission',
      always: shown,
      hasPicture: false,
    });
    expect(item).not.toHaveProperty('subChatId');
    expect((await phone({ type: 'overview' })).bot).toMatchObject({
      status: 'needs_you',
      needsYou: true,
      unread: true,
    });
  });

  it('has the words a question is about in the question itself', async () => {
    const words = { question: 'Shall I answer Ana?', words: 'Friday at 10?', to: 'Ana' };
    host.agent = ({ call }) => call('bot_ask', { ...words, kind: 'question' });
    const { id } = await ask();
    await phone({ type: 'botDecide', id, say: 'yes' });
    const question = 'Shall I answer Ana?\nTo: Ana\nFriday at 10?';
    expect(isLongAsk(question)).toBe(false);
    const preview = 'To: Ana\n\nFriday at 10?';
    expect(await reaches(id, 'needs_you')).toMatchObject({ question, preview });
  });

  it('takes a yes once, and says why a second one does nothing', async () => {
    host.agent = worksForever;
    const { id } = await ask();
    await phone({ type: 'botDecide', id, say: 'yes' });
    expect(await reaches(id, 'running')).toMatchObject({ said: 'yes', doing: 'Reading a page' });
    await expect(phone({ type: 'botDecide', id, say: 'yes' })).rejects.toMatchObject({
      status: 409,
      message: 'That job has moved on. Look at it again.',
    });
    await phone({ type: 'botStop', id });
    expect(await reaches(id, 'cancelled')).toMatchObject({ preview: null });
  });

  it('takes a not now', async () => {
    const { id } = await ask();
    await phone({ type: 'botDecide', id, say: 'no' });
    expect(await itemOf(id)).toMatchObject({ state: 'cancelled', said: 'no' });
    expect(host.sent).toEqual([]);
  });

  it('allows always only for exactly what the app asks now', async () => {
    const { id } = await ask();
    const app = findApp('stockroom');
    if (!app?.local?.bot) throw new Error('not added');
    const bot = { ...app.local.bot, sites: [SHOP, 'https://bank.example'] };
    saveApp({ ...app, local: { ...app.local, bot } });
    await expect(phone({ type: 'botAlways', id, shown })).rejects.toMatchObject({
      status: 409,
      message: 'What this app asks for just changed. Check it again.',
    });
    expect(await itemOf(id)).toMatchObject({ state: 'waiting' });
    expect(findApp('stockroom')?.local?.bot?.mode).toBe('ask');
    const sites = [SHOP, 'https://bank.example'];
    await phone({ type: 'botAlways', id, shown: { ...shown, sites } });
    expect(findApp('stockroom')?.local?.bot?.mode).toBe('auto');
  });

  it('refuses an always that came with anything else than sites and a reason', async () => {
    const { id } = await ask();
    const more = { ...shown, tells: { sold: 'You sold a phone' } };
    await expect(phone({ type: 'botAlways', id, shown: more })).rejects.toMatchObject({
      status: 400,
    });
  });

  it('passes an answer on, and tries again', async () => {
    host.agent = ({ call }) =>
      call('bot_ask', { question: 'What colour is it?', kind: 'question' });
    const { id } = await ask();
    await phone({ type: 'botDecide', id, say: 'yes' });
    expect(await reaches(id, 'needs_you')).toMatchObject({ question: 'What colour is it?' });
    host.agent = ({ call }) => call('bot_finish', { ok: false, summary: 'The site was down.' });
    await expect(
      phone({ type: 'botAnswer', id, text: 'Yes', shown: 'Other words' }),
    ).rejects.toMatchObject({ status: 409 });
    await phone({ type: 'botAnswer', id, text: ' Blue ' });
    expect(await reaches(id, 'failed')).toMatchObject({ summary: 'The site was down.' });
    expect(host.sent.at(-1)?.text).toMatch('Blue');
    await expect(phone({ type: 'botAnswer', id, text: 'Red' })).rejects.toMatchObject({
      status: 409,
    });
    host.agent = worksForever;
    await phone({ type: 'botRetry', id });
    await reaches(id, 'running');
  });

  it('is seen, and is woken', async () => {
    await home();
    await ask();
    expect((await home()).unread).toBe(true);
    host.now += 1;
    await phone({ type: 'botSeen' });
    expect((await home()).unread).toBe(false);
    setPaused(true);
    await phone({ type: 'botWake' });
    expect((await home()).status).not.toBe('asleep');
  });

  it('sets when it answers people, and shows what waits for that', async () => {
    const times = { wait: { from: 60, to: 90 }, quiet: { from: '11:00', to: '13:00' } };
    await phone({ type: 'botReplies', times });
    host.addApp('auto');
    const { id } = await ask({ isReply: true });
    expect((await home()).replyTimes).toEqual(times);
    expect((await itemOf(id))?.beginsAt).toBeGreaterThan(host.now + 3_600_000);
  });

  it('sets whether they see messages before they go, which is off at first', async () => {
    expect((await home()).asksToSend).toBe(false);
    await phone({ type: 'botAsksToSend', on: true });
    expect((await home()).asksToSend).toBe(true);
  });

  it('says that work waits for the usage limit, and until when', async () => {
    host.addApp('auto');
    holdForLimit(host.now + 3_600_000);
    const { id } = await ask();
    expect((await itemOf(id))?.heldUntil).toBe(host.now + 3_660_000);
  });
});

describe('what its chat opens on', () => {
  it('is the newest that ended since they looked', async () => {
    host.addApp('auto');
    await home();
    host.now += 1_000;
    const fails: typeof host.agent = ({ call }) =>
      call('bot_finish', { ok: false, summary: 'No luck.' });
    host.agent = fails;
    const first = await ask();
    await reaches(first.id, 'failed');
    host.now += 1_000;
    const second = await ask({ key: 'phone-2' });
    await reaches(second.id, 'failed');
    expect((await home()).news).toBe(second.id);
    await phone({ type: 'botSeen' });
    expect((await home()).news).toBeNull();
    // An app's job that went well is no news, as on the computer.
    host.now += 1_000;
    host.agent = finishes;
    await reaches((await ask({ key: 'phone-3' })).id, 'done');
    expect((await home()).news).toBeNull();
  });
});

describe('a picture', () => {
  const withPhoto = async (bytes: Buffer) => {
    const folder = mkdtempSync(join(tmpdir(), 'bot-phone-'));
    mkdirSync(join(folder, 'photos'));
    writeFileSync(join(folder, 'photos', 'blue.jpg'), bytes);
    host.addApp('ask', 'stockroom', folder);
    return ask({ files: ['photos/blue.jpg'] });
  };

  it('goes to the phone for a job it shows, and for nothing else', async () => {
    const { id } = await withPhoto(Buffer.from('small'));
    expect(await itemOf(id)).toMatchObject({ hasPicture: true });
    expect(await phone({ type: 'botPicture', id })).toEqual({
      image: `data:image/jpeg;base64,${Buffer.from('small').toString('base64')}`,
    });
    expect(await phone({ type: 'botPicture', id: 'another' })).toEqual({ image: null });
    expect(await phone({ type: 'botPicture', id: '../secret' })).toEqual({ image: null });
  });

  it('goes to the phone for each photo that came with news', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'bot-phone-'));
    const files = ['a.jpg', 'b.jpg'].map((name) => join(folder, name));
    for (const file of files) writeFileSync(file, file);
    host.addApp('ask');
    const app = findApp('stockroom');
    if (!app?.local?.bot) throw new Error('not added');
    const bot = { ...app.local.bot, tells: { found: 'It found a phone' } };
    saveApp({ ...app, local: { ...app.local, bot } });
    const news = { key: 'n1', event: 'found', text: 'A phone', data: null };
    const { id } = tellNews('stockroom', news, files);
    expect(await itemOf(id)).toMatchObject({ hasPicture: true, photoCount: 2 });
    const image = `data:image/jpeg;base64,${Buffer.from(files[1]).toString('base64')}`;
    expect(await phone({ type: 'botPicture', id, index: 1 })).toEqual({ image });
  });

  it('in a message goes to the phone for the chat that holds it, and for no other', async () => {
    const PNG = Buffer.from('\x89PNG\r\n\x1a\nlamp', 'latin1').toString('base64');
    const part = { type: 'data-image', data: { mediaType: 'image/png', base64Data: PNG } };
    for (const [chatId, id, parts] of [
      ['chat-lamp', 'subchat-lamp', [part]],
      ['chat-desk', 'subchat-desk', []],
    ] as const) {
      await host.db.insert(schema.chats).values({ id: chatId });
      const messages = JSON.stringify([{ id: 'm1', role: 'user', parts }]);
      await createSubChat(host.db, { id, chatId, messages });
    }
    const lamp = { chatId: 'chat-lamp', subChatId: 'subchat-lamp' };
    const { messages } = await phone({ type: 'chat', id: lamp.chatId });
    const picture = 'part:0:m1';
    expect(messages[0].parts).toEqual([
      { type: 'attachment', kind: 'image', name: 'Image', picture },
    ]);
    const ask = { type: 'chatPicture', picture } as const;
    expect(await phone({ ...ask, ...lamp })).toEqual({ image: `data:image/png;base64,${PNG}` });
    const desk = { chatId: 'chat-desk', subChatId: 'subchat-desk' };
    expect(await phone({ ...ask, ...desk })).toEqual({ image: null });
    await expect(phone({ ...ask, ...desk, subChatId: lamp.subChatId })).rejects.toMatchObject({
      status: 404,
    });
  });
});
