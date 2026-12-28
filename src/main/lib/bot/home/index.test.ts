import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BOT_PROFILE, type BotItem } from '../../../../shared/types/bot';
import { setAppBotMode } from '../../apps';
import { findApp, saveApp } from '../../apps/installed';
import { resetAppRunnerForTests } from '../../apps/runner';
import * as database from '../../db';
import { archiveChat, countChatsByProject, listAllChats } from '../../db/repos/chats';
import { appendUserMessage, readSubChatRow } from '../../db/repos/sub-chats';
import { chats, claudeCodeCredentials } from '../../db/schema';
import { listOpenTabs, rowOf } from '../../brief/gather';
import { readMobileChats } from '../../mobile/domain/read';
import { botRouter } from '../../trpc/routers/bot';
import { deleteRouter } from '../../trpc/routers/chats/delete';
import { listRouter } from '../../trpc/routers/chats/list';
import { startBot, stopBot } from '..';
import { tellNews } from '../news';
import { type JobRequest, requestJob } from '../requests';
import { checkRoutines } from '../routines';
import { BOT_TIMING } from '../runner';
import { botScope, judgeBotSite, judgeBotTool, resetBotScopesForTests } from '../scope';
import { type AgentTurn, finishes, SHOP, TestHost, worksForever } from '../test-host';
import { botToolList, type ToolCall } from '../tools';
import { countSignedIn } from './customize';
import { serveBotPicture } from './files';
import { homeHost } from './host';
import { homePrompt, setHomeTools, tellBot } from './registry';
import { HOME_TOOLS } from './tools';

const caller = botRouter.createCaller({ getWindow: () => null });
const DEFAULT_TIMING = { ...BOT_TIMING };
const HOUR_MS = 3_600_000;

let host: TestHost;

beforeEach(async () => {
  host = new TestHost();
  vi.spyOn(database, 'getDatabase').mockImplementation(() => host.db);
  Object.assign(BOT_TIMING, DEFAULT_TIMING, { pollMs: 1 });
  await startBot();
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
    instructions: 'Post it for 120 pounds.',
    tools: ['get_phone'],
    sites: [SHOP],
    files: [],
    ...request,
  });

const items = async (): Promise<BotItem[]> => (await caller.home()).items;
const reaches = (id: string, state: BotItem['state']) =>
  vi.waitFor(async () => {
    const item = (await items()).find((each) => each.id === id);
    expect(item?.state).toBe(state);
    return item;
  });
/** Calls a tool in the bot's chat and gives what it says. */
async function callTool(name: string, args?: ToolCall['arguments']) {
  const { content, isError } = await host.use(name, args);
  return { said: content.map(({ text }) => text).join('\n'), isError };
}
const works = async (name: string, args?: ToolCall['arguments']) => {
  const { said, isError } = await callTool(name, args);
  expect(isError, said).toBe(false);
  return said;
};
const refused = async (name: string, args?: ToolCall['arguments']) => {
  const { said, isError } = await callTool(name, args);
  expect(isError, said).toBe(true);
  return said;
};
const appMode = async () => findApp('stockroom')?.local?.bot?.mode;
const rules = async () => (await caller.home()).instructions;
const setRules = async (memory: string) => caller.setMemory({ memory, shown: await rules() });

describe('its one chat', () => {
  it('is made on first open, with nothing connected, and stays the same one', async () => {
    const first = await caller.home();
    expect(first).toMatchObject({ needsLogin: false, items: [], tasks: [], status: 'idle' });
    expect(await caller.home()).toEqual(first);
    const [chat] = await host.db.select().from(chats).where(eq(chats.id, first.chatId));
    expect(chat).toMatchObject({ name: BOT_PROFILE.name, accountId: 'login', projectId: null });
    expect(readSubChatRow(host.db, first.subChatId)?.mode).toBe('agent');
  });

  it('is in no chat list, but on the phone, and opens as the bot', async () => {
    const { chatId } = await caller.home();
    expect(await listAllChats(host.db)).toEqual([]);
    expect(await countChatsByProject(host.db)).toEqual([]);
    const lists = listRouter.createCaller({ getWindow: () => null });
    expect(await lists.listByIds({ ids: [chatId] })).toEqual([]);
    const phone = await readMobileChats({ limit: 10 });
    expect(phone.items).toMatchObject([{ id: chatId, name: BOT_PROFILE.name }]);
    expect(rowOf(listOpenTabs(host.db)[0]).target).toEqual({ view: 'bot' });
  });

  it('cannot be archived, or deleted from the phone', async () => {
    const { chatId } = await caller.home();
    expect(() => archiveChat(host.db, chatId)).toThrow("can't be archived");
    const chat = deleteRouter.createCaller({ getWindow: () => null });
    await expect(chat.delete({ id: chatId })).rejects.toThrow("can't be deleted");
    expect((await caller.home()).chatId).toBe(chatId);
  });

  it('is made anew when it is gone, and takes a login added later', async () => {
    host.db.delete(claudeCodeCredentials).run();
    const { chatId, needsLogin } = await caller.home();
    expect(needsLogin).toBe(true);
    host.db.insert(claudeCodeCredentials).values({ id: 'new', type: 'claude-code' }).run();
    expect(await caller.home()).toMatchObject({ chatId, needsLogin: false });
    host.db.delete(chats).run();
    expect((await caller.home()).chatId).not.toBe(chatId);
  });

  it('has all an ordinary chat has, its own tools, and its name and instructions', async () => {
    const { subChatId } = await caller.home();
    await caller.setProfile({ name: 'Bo' });
    await setRules('Keep prices round.');
    const all = [{ name: 'browser_open' }, { name: 'requestSwitchProject' }];
    const names = botToolList(subChatId, all).map(({ name }) => name);
    expect(names).toEqual(
      expect.arrayContaining(['browser_open', 'remember', 'schedule', 'set_app']),
    );
    expect(names).not.toContain('requestSwitchProject');
    expect(await refused('requestSwitchProject')).toMatch('stays where it is');
    expect(homePrompt(subChatId)).toMatch(/You are Bo[\s\S]*Keep prices round\./);
    expect(botToolList('another', all)).toBe(all);
    expect(homePrompt('another')).toBe('');
  });

  it('gets its tools back when Frink starts again', async () => {
    const { subChatId } = await caller.home();
    await stopBot();
    setHomeTools(null);
    await startBot();
    expect(homePrompt(subChatId)).toMatch(`You are ${BOT_PROFILE.name}`);
  });
});

describe('what the owner says', () => {
  beforeEach(async () => void (await caller.home()));

  it('is remembered and forgotten a line at a time', async () => {
    await host.say('never go under 100 pounds. And write short messages');
    await works('remember', { text: 'Never go under\n100 pounds.' });
    await setRules('Never go under 100 pounds.\nWrite short messages.');
    expect(await rules()).toBe('Never go under 100 pounds.\nWrite short messages.');
    expect(await refused('forget', { text: 'colour' })).toMatch('Write short messages.');
    await host.say('forget the 100 pounds');
    await works('forget', { text: 'under 100' });
    expect(await rules()).toBe('Write short messages.');
    await setRules(Array(10).fill('x'.repeat(395)).join('\n'));
    await host.say('Always say hello first to anybody who writes');
    const text = 'Always say hello first to anybody who writes';
    expect(await refused('remember', { text })).toMatch('full');
  });

  it('becomes a task that looks at any site, with no app at all', async () => {
    const instructions = 'Look up the going price and say if it moved.';
    const when = { kind: 'weekdays', time: '13:00' };
    await host.say('Check prices every weekday at 1');
    await works('schedule', { title: 'Check prices', instructions, when, sites: 'any' });
    const [task] = (await caller.home()).tasks;
    expect(task).toMatchObject({ title: 'Check prices', nextAt: host.now + HOUR_MS });
    let turn: AgentTurn | undefined;
    host.agent = (sent) => {
      turn = sent;
      return worksForever(sent);
    };
    host.now += HOUR_MS;
    checkRoutines();
    await vi.waitFor(() => expect(turn?.text).toMatch('any public site'));
    const [item] = await items();
    expect(item).toMatchObject({ title: 'Check prices', state: 'running', app: null });
    await caller.cancel({ id: item.id });
    await reaches(item.id, 'cancelled');
  });

  it('skips the weekend, and does a one-off once', async () => {
    const instructions = 'Say hello.';
    await host.say('Say hello at 9 on weekdays, and once at 1');
    // The test day is a Wednesday.
    host.now = new Date(2026, 5, 12, 12, 0).getTime();
    const morning = { kind: 'weekdays', time: '09:00' };
    await works('schedule', { title: 'Morning', instructions, when: morning, sites: 'any' });
    expect((await caller.home()).tasks[0].nextAt).toBe(new Date(2026, 5, 15, 9, 0).getTime());
    await works('unschedule', { id: (await caller.home()).tasks[0].id });
    const past = { kind: 'once', at: '2026-06-12T11:00' };
    const once = { title: 'Hello', instructions, sites: 'any' };
    expect(await refused('schedule', { ...once, when: past })).toMatch('has passed');
    await works('schedule', { ...once, when: { kind: 'once', at: '2026-06-12T13:00' } });
    host.now += HOUR_MS;
    checkRoutines();
    checkRoutines();
    expect((await caller.home()).tasks).toEqual([]);
    expect(await items()).toHaveLength(1);
  });

  it('owns up to a one-off that Frink slept through', async () => {
    const when = { kind: 'once', at: '2026-06-10T13:00' };
    await host.say('Say hello at 1');
    await works('schedule', { title: 'Hello', instructions: 'Say it.', when, sites: 'any' });
    host.now += 24 * HOUR_MS;
    checkRoutines();
    expect(await items()).toMatchObject([
      { state: 'failed', summary: expect.stringMatching('due') },
    ]);
    expect(host.notified.at(-1)).toMatch('couldn’t finish this: Hello');
  });

  it('must name a site before a task may act there, or say yes to it', async () => {
    const task = {
      title: 'Relist',
      instructions: 'Relist the lamp.',
      when: { kind: 'daily', time: '09:00' },
      sites: ['shop.example/sell'],
    };
    expect(await refused('schedule', task)).toMatch(`has not named ${SHOP}`);
    expect(await refused('schedule', task)).toMatch('has not named');
    await host.say('Yes, do it');
    await works('schedule', task);
    await host.say('Also relist it on Bazaar every day');
    await works('schedule', { ...task, sites: ['https://www.bazaar.example'] });
    expect((await caller.home()).tasks.map(({ sites }) => sites)).toEqual([
      [SHOP],
      ['https://www.bazaar.example'],
    ]);
    await setRules('Never use Bazaar.');
    expect(await refused('schedule', { ...task, sites: ['https://bazaar.example'] })).toMatch(
      'rule out',
    );
  });

  it('is not a task on any site for an address on this computer', async () => {
    const when = { kind: 'daily', time: '09:00' };
    await host.say('Look at localhost:4000 every day at 9');
    for (const address of ['http://localhost:4000/list', '192.168.1.4', 'http://nas.local']) {
      const task = { title: 'Look', instructions: `Look at ${address}.`, when };
      expect(await refused('schedule', task)).toMatch(/only for sites on the internet/);
    }
    const instructions = 'Look at http://localhost:4000 and https://shop.example.';
    await works('schedule', { title: 'Look', instructions, when, sites: ['localhost:4000'] });
  });

  it('is a reminder that needs no site or app', async () => {
    await host.say('Remind me at 1 to call the bank');
    const when = { kind: 'once', at: '2026-06-10T13:00' };
    const task = { title: 'Bank', instructions: 'Call the bank.', when, reminder: true };
    await works('schedule', { ...task, apps: ['Nothing'] });
    expect((await caller.home()).tasks).toMatchObject([{ isReminder: true, sites: [] }]);
  });

  it('changes a task, and says so when there is none', async () => {
    const task = { title: 'Look', instructions: 'Look.', when: { kind: 'every', minutes: 60 } };
    await host.say('Have a look every hour');
    await works('schedule', { ...task, sites: 'any' });
    const [{ id }] = (await caller.home()).tasks;
    await works('schedule', { ...task, id, title: 'Look twice', sites: 'any' });
    expect((await caller.home()).tasks).toMatchObject([{ id, title: 'Look twice' }]);
    expect(await refused('schedule', { ...task, id: 'none', sites: 'any' })).toMatch('no task');
    expect(await refused('unschedule', { id: 'none' })).toMatch('no task');
    expect(await refused('schedule', { ...task, sites: 'any', apps: ['Diary'] })).toMatch('no app');
    expect(await refused('schedule', { title: 'Look' })).toMatch('instructions');
    const [own] = (await works('tasks')).split('\n');
    expect(JSON.parse(own)).toMatchObject({ comingUp: [{ id }], asleep: false });
  });
});

describe('a task on any site', () => {
  it('only reads, keeps off what the owner rules out, and gets reading tools', async () => {
    host.addApp('ask');
    await caller.home();
    await setRules('Stay away from Bazaar.');
    await host.say('Have a look in Stockroom every hour');
    let turn: AgentTurn | undefined;
    host.agent = (sent) => {
      turn = sent;
      return worksForever(sent);
    };
    const when = { kind: 'every', minutes: 60 };
    const task = { title: 'Look', instructions: 'Look.', when, sites: 'any', apps: ['stockroom'] };
    await works('schedule', task);
    host.now += HOUR_MS;
    checkRoutines();
    const { subChatId, call } = await vi.waitFor(() => {
      if (!turn) throw new Error('not started');
      return turn;
    });
    const scope = botScope(subChatId);
    if (!scope) throw new Error('no limits');
    const mayRead = (origin: string) => judgeBotSite(scope, origin).allowed;
    expect(mayRead('https://news.example')).toBe(true);
    for (const site of [
      'https://www.bazaar.example',
      'http://localhost:3000',
      'http://192.168.1.1',
      'http://printer.local',
    ])
      expect(mayRead(site), site).toBe(false);
    const mayCall = (tool: string) => judgeBotTool(subChatId, `mcp__app_stockroom__${tool}`);
    expect(mayCall('get_phone')?.allowed).toBe(true);
    expect(mayCall('delete_phone')?.allowed).toBe(false);
    const click = await call('browser_act', { action: 'click', ref: 'e1' });
    expect(click).toMatchObject({ isError: true });
    expect(click.content[0].text).toMatch('may only read');
  });
});

describe('an app that asks', () => {
  beforeEach(async () => {
    host.addApp('ask');
    await caller.home();
  });

  it('waits in the chat, and one yes is for one job', async () => {
    const { id } = await ask();
    const [item] = await items();
    expect(item).toMatchObject({
      ask: 'permission',
      app: { id: 'stockroom', name: 'Stockroom' },
      always: { sites: [SHOP], why: 'Post your listings' },
    });
    expect(await refused('answer', { id, reply: 'yes' })).toMatch('not replied');
    await host.say('yes');
    await works('answer', { id, reply: 'yes' });
    await reaches(id, 'done');
    expect((await ask({ key: 'phone-2' })).state).toBe('waiting');
  });

  it('starts at once after an always, which is only for what was shown', async () => {
    const { id } = await ask();
    const wrong = { sites: ['https://other.example'], why: 'Post your listings' };
    await expect(caller.decide({ id, say: 'always', shown: wrong })).rejects.toThrow('changed');
    await host.say('always');
    await works('answer', { id, reply: 'always' });
    await reaches(id, 'done');
    expect((await ask({ key: 'phone-2' })).state).toBe('queued');
  });

  it('drops a job after a no, from the chat or a button', async () => {
    const { id } = await ask();
    await works('answer', { id, reply: 'no' });
    expect((await items())[0].state).toBe('cancelled');
    const second = await ask({ key: 'phone-2' });
    await caller.decide({ id: second.id, say: 'no' });
    expect((await items())[1]).toMatchObject({ state: 'cancelled', said: 'no' });
    await expect(caller.decide({ id, say: 'yes' })).rejects.toThrow('moved on');
    expect(await refused('answer', { id, reply: 'no' })).toMatch('not waiting');
  });

  it('is allowed by a button for one, or for always', async () => {
    const first = await ask();
    await caller.decide({ id: first.id, say: 'yes' });
    await reaches(first.id, 'done');
    const second = await ask({ key: 'phone-2' });
    const shown = (await items()).find(({ id }) => id === second.id)?.always;
    if (!shown) throw new Error('nothing shown');
    await caller.decide({ id: second.id, say: 'always', shown });
    expect((await reaches(second.id, 'done'))?.said).toBe('always');
    expect(await appMode()).toBe('auto');
    expect((await caller.home()).always).toEqual([
      { appId: 'stockroom', name: 'Stockroom', ...shown },
    ]);
    await caller.askFirst({ id: 'stockroom' });
    expect((await caller.home()).always).toEqual([]);
  });

  it('is stopped, or let work by itself, by what is said', async () => {
    await works('set_app', { app: 'stockroom', may: 'never' });
    await expect(ask()).rejects.toThrow('turned the bot off');
    expect(await refused('set_app', { app: 'Stockroom', may: 'always' })).toMatch(SHOP);
    expect(await refused('set_app', { app: 'Stockroom', may: 'always' })).toMatch('Tell them');
    expect(await appMode()).toBe('off');
    await host.say('Yes, always');
    await works('set_app', { app: 'Stockroom', may: 'always' });
    expect(await appMode()).toBe('auto');
  });

  it('has its job stopped by what is said', async () => {
    host.agent = worksForever;
    const { id } = await ask();
    await caller.decide({ id, say: 'yes' });
    await reaches(id, 'running');
    expect(await works('tasks')).toMatch(id);
    await works('stop', { id });
    expect((await reaches(id, 'cancelled'))?.said).toBe('yes');
    expect(await refused('stop', { id })).toMatch('is over');
  });

  it('gives a question its answer', async () => {
    host.agent = ({ call, text }) =>
      text.includes('The owner answered:\nthe blue one')
        ? call('bot_finish', { ok: true, summary: 'Posted it.', proof: 'Seen.' })
        : call('bot_ask', { question: 'Which one?', kind: 'question' });
    const { id } = await ask();
    await caller.decide({ id, say: 'yes' });
    expect(await reaches(id, 'needs_you')).toMatchObject({
      ask: 'question',
      question: 'Which one?',
    });
    expect(await refused('answer', { id, reply: 'The blue one' })).toMatch('not replied');
    await host.say('the blue one');
    await works('answer', { id, reply: 'The blue one' });
    await reaches(id, 'done');
  });
});

describe('news of an app', () => {
  const tells = { bought: 'You bought a phone', sold: 'You sold a phone' };
  const tell = (key: string, event = 'bought', data: string | null = null) =>
    tellNews('stockroom', { key, event, text: `News ${key}`, data });
  const LOOK_UP = {
    title: 'Look up the price',
    instructions: 'Find what this phone sells for.',
    when: { kind: 'event', app: 'Stockroom', event: 'bought' },
  };

  function addNews(all: Record<string, string>): void {
    const app = findApp('stockroom');
    if (!app?.local?.bot) throw new Error('not added');
    const bot = { ...app.local.bot, tells: all };
    saveApp({ ...app, local: { ...app.local, bot } });
  }

  beforeEach(async () => {
    host.addApp('ask');
    addNews(tells);
    await caller.home();
  });

  it('is listed with what each app tells, marked as data', async () => {
    tell('1', 'bought', 'Blue, 128 GB');
    await works('set_app', { app: 'Stockroom', news: 'off', event: 'sold' });
    const [own, ...theirs] = (await works('tasks')).split('\n');
    expect(own).not.toMatch('You bought a phone');
    const text = theirs.join('\n');
    expect(text).toMatch('kind="app-data"');
    expect(text).toMatch('{"event":"bought","words":"You bought a phone","on":true}');
    expect(text).toMatch('{"event":"sold","words":"You sold a phone","on":false}');
    expect(text).toMatch('{"app":"Stockroom","said":"News 1","details":"Blue, 128 GB"}');
    const { subChatId } = await caller.home();
    expect(homePrompt(subChatId)).toMatch(
      /just say yes, the moment it happens, and set up nothing/,
    );
    // It is not in what the bot can read of the chat.
    expect(homePrompt(subChatId)).toMatch(/"what's it worth\?"[^.]*newsAlreadyShown in tasks/);
    // Naming the app takes a yes of its own, and a job that only looks things up can use few tools.
    const schedule = HOME_TOOLS.find(({ name }) => name === 'schedule');
    expect(JSON.stringify(schedule)).toMatch(
      /is given the news and its details: leave that app out/,
    );
  });

  it('starts a task the owner asked for, without a question', async () => {
    await host.say('When I buy a phone, look up what it sells for');
    expect(await works('schedule', LOOK_UP)).toMatch('each time the app says so');
    expect((await caller.home()).tasks).toMatchObject([
      {
        when: { kind: 'event', appId: 'stockroom', event: 'bought' },
        whenSays: 'When Stockroom says: You bought a phone',
      },
    ]);
    // What it starts on is in the words of the app, so it is marked as data.
    const [own, ...theirs] = (await works('tasks')).split('\n');
    expect(own).toMatch('Look up the price');
    expect(own).not.toMatch('You bought a phone');
    expect(theirs.join('\n')).toMatch('"whenSays":"When Stockroom says: You bought a phone"');
    tell('1');
    await vi.waitFor(() => expect(host.sent[0]?.text).toMatch('News 1'));
  });

  it.each([
    'Every time I buy a phone, look up what it sells for',
    'every time I buy a new phone, can you look up the price?',
    'Could you look up the price when I buy phones?',
    'Look up the price as soon as a phone is bought',
    'Every time I buy a phone, work out the price I can ask for it',
    'every time i buy a phone look up what it sells for',
    'Hey Pip, I want you to look up the price when I buy a phone',
    'Whenever Stockroom says I bought a phone, look up the price',
    'Every time I buy a phone, see what it sells for',
    'Every time I buy a phone see what it sells for',
    'Every time I buy a phone, research the price',
    'Every time I buy a phone, do a price check',
    'Every time I buy a phone, go and find the price',
    'Every time I buy a phone, google it',
    'Every time I buy a phone, price it up',
    'Pip look up the price whenever I buy a phone',
    'From now on look up the price when I buy a phone',
    'Every time I buy a phone, look up the price. No rush',
    'Every time I buy a phone, look up the price, no hurry.',
  ])('starts a task for "%s"', async (said) => {
    await host.say(said);
    expect(await works('schedule', LOOK_UP)).toMatch('Set up');
  });

  it.each([
    'What happened when I sold that?',
    'what happened when I sold my phone',
    'I was so happy when I sold that phone',
    'Can you check what I paid when I bought this phone?',
    'when the page loads read it',
    'Every time I go out it rains',
    'Look at the news every day at 9',
    'Stop telling me when I buy phones',
    'Every time I sell a phone, look up the price',
    'Every time I sell a phone, look up what I can buy',
    'Whenever Stockroom says something, look up the price',
    'When I see the constructor, look up the price',
    'Every time I buy a phone it breaks',
    'Every time I buy a phone, it breaks',
    'I look up the price every time I buy a phone',
    'Every time I buy a phone I check the price',
    'Every time I buy a phone, post takes a week',
    'Every time I buy a phone, text messages flood in',
    'Every time I buy a phone do I need a receipt',
    'Every time I buy a phone, look up the price. Never do that',
    'Every time I buy a phone, look up the price. Nevermind',
  ])('starts no task without a yes for "%s"', async (said) => {
    await host.say(said);
    expect(await refused('schedule', LOOK_UP)).toMatch('has not clearly asked');
    await host.say('yes');
    expect(await works('schedule', LOOK_UP)).toMatch('Set up');
  });

  it.each([
    ['Tell me when I buy phones', true],
    ['can you tell me when I buy a phone again?', true],
    ['turn the Stockroom news back on', true],
    ['Tell me a joke', false],
    ['any news?', false],
    ['Hear me out', false],
    ['tell me again', false],
    ['Tell me about this phone', false],
    ['What did you tell me when I bought that phone?', false],
  ])('is on again without a question after "%s": %s', async (said, isOn) => {
    const news = { app: 'Stockroom', event: 'bought' };
    await works('set_app', { ...news, news: 'off' });
    await host.say(said);
    const { said: told, isError } = await callTool('set_app', { ...news, news: 'on' });
    expect(!isError, told).toBe(isOn);
  });

  it.each([
    'Forget it',
    'Nevermind',
    'nvm',
    'I changed my mind',
    'Leave it',
    'Scratch that',
    'Skip it',
    'ok, on reflection it can wait',
    `Better not. ${'I have thought about it. '.repeat(20)}`,
  ])('starts no task without a yes once the owner went on with "%s"', async (later) => {
    await host.say('Every time I buy a phone, look up the price');
    await host.say(later);
    expect(await refused('schedule', LOOK_UP)).toMatch('has not clearly asked');
  });

  it.each(['thanks', 'Ok, thank you so much!', 'No rush', '👍'])(
    'starts a task also when the owner went on with "%s"',
    async (later) => {
      await host.say('Every time I buy a phone, look up the price');
      await host.say(later);
      expect(await works('schedule', LOOK_UP)).toMatch('Set up');
    },
  );

  it('starts a task by a yes only on the words the owner was asked about', async () => {
    await host.say('Every time I buy a phone, look up the price');
    addNews({ ...tells, bought: 'You were outbid' });
    const said = await refused('schedule', LOOK_UP);
    expect(said).toMatch(
      /each time Stockroom says this[\s\S]*kind="app-data"[\s\S]*You were outbid/,
    );
    addNews({ ...tells, bought: 'A parcel is late' });
    await host.say('yes');
    expect(await refused('schedule', LOOK_UP)).toMatch('A parcel is late');
    await host.say('yes');
    expect(await works('schedule', LOOK_UP)).toMatch('Set up');
  });

  it('is not asked about again once it is on', async () => {
    const both = { app: 'Stockroom', may: 'always', news: 'on' };
    await works('set_app', { app: 'Stockroom', news: 'off' });
    expect(await refused('set_app', both)).toMatch(/not said always[\s\S]*Ask the owner/);
    await host.say('yes');
    expect(await refused('set_app', both)).toMatch(/not said always[\s\S]*Done: that news/);
    await host.say('always');
    expect(await works('set_app', both)).toMatch(/set to always\. Done: that news/);
  });

  it('is on again by a yes only in the words the owner was asked about', async () => {
    const news = { app: 'Stockroom', news: 'on' };
    for (const ask of [news, { ...news, event: 'bought' }]) {
      addNews(tells);
      await works('set_app', { ...ask, news: 'off' });
      expect(await refused('set_app', ask)).toMatch(/Ask the owner[\s\S]*You bought a phone/);
      addNews({ ...tells, bought: 'You were outbid' });
      await host.say('yes');
      expect(await refused('set_app', ask)).toMatch('You were outbid');
      await host.say('yes');
      expect(await works('set_app', ask)).toMatch('is on');
    }
  });

  it('is all on again only when the owner means all of it', async () => {
    addNews({ ...tells, late: 'A parcel is late' });
    await works('set_app', { app: 'Stockroom', news: 'off' });
    await host.say('Tell me when I buy phones again');
    expect(await refused('set_app', { app: 'Stockroom', news: 'on' })).toMatch('Ask the owner');
    await host.say('Turn all the Stockroom news back on');
    expect(await works('set_app', { app: 'Stockroom', news: 'on' })).toMatch('is on');
  });

  it('starts nothing the owner did not ask for, that is unknown, or that is off', async () => {
    await host.say('When is the meeting?');
    expect(await refused('schedule', LOOK_UP)).toMatch('has not clearly asked');
    const when = { ...LOOK_UP.when, event: 'refunded' };
    expect(await refused('schedule', { ...LOOK_UP, when })).toMatch(
      /does not tell refunded[\s\S]*You bought a phone[\s\S]*nearest thing/,
    );
    const other = { ...LOOK_UP.when, app: 'Diary' };
    expect(await refused('schedule', { ...LOOK_UP, when: other })).toMatch('no app called');
    await works('set_app', { app: 'Stockroom', news: 'off' });
    expect(await refused('schedule', LOOK_UP)).toMatch('turned that news of Stockroom off');
    expect((await caller.home()).tasks).toEqual([]);
  });

  it('is turned off by what is said, at once, and on again only by the owner', async () => {
    await host.say('Every time I buy a phone, look up the price');
    await works('schedule', LOOK_UP);
    await host.say('Stop telling me when I buy phones');
    const off = { app: 'Stockroom', news: 'off', event: 'bought' };
    expect(await works('set_app', off)).toMatch('do nothing until it is on: Look up the price');
    expect(() => tell('1')).toThrow('turned this news off');
    tell('2', 'sold');
    const on = { ...off, news: 'on' };
    expect(await refused('set_app', on)).toMatch('Ask the owner');
    await host.say('Tell me when I buy phones again');
    await host.say('thanks');
    expect(await works('set_app', on)).toMatch('is on');
    tell('1');
    expect((await items()).filter(({ isNews }) => isNews)).toHaveLength(2);
  });

  it('is no work, so neither setting changes the other', async () => {
    await works('set_app', { app: 'Stockroom', may: 'never' });
    tell('1');
    expect(await refused('set_app', { app: 'Stockroom' })).toMatch('Say what changes');
    const both = { app: 'Stockroom', may: 'never', news: 'off' };
    expect(await works('set_app', both)).toMatch(/set to never\. Done: that news/);
    expect(await refused('set_app', { ...both, event: 'refunded' })).toMatch('does not tell');
    // Refusing one leaves out neither the other nor what came of it.
    const mixed = { app: 'Stockroom', may: 'always', news: 'off' };
    host.addApp('ask');
    addNews(tells);
    expect(await refused('set_app', mixed)).toMatch(/not said always[\s\S]*Done: that news/);
    expect(() => tell('2')).toThrow('turned this news off');
    const other = { app: 'Stockroom', may: 'never', news: 'on' };
    expect(await refused('set_app', other)).toMatch(/set to never\.[\s\S]*Ask the owner/);
    expect(await appMode()).toBe('off');
    host.addApp('ask', 'diary');
    expect(await works('set_app', { app: 'diary', news: 'off' })).toMatch(
      'tells the owner nothing',
    );
  });
});

describe('what the chat shows', () => {
  beforeEach(() => host.addApp('auto'));

  it('shows work as it goes, then what came of it', async () => {
    host.agent = worksForever;
    const { id } = await ask();
    const live = { doing: 'Reading a page', picture: expect.stringMatching(/^data:image/) };
    expect(await reaches(id, 'running')).toMatchObject({ live, proofLink: null });
    expect(await caller.home()).toMatchObject({
      status: 'working',
      lastLine: 'Post the blue phone',
    });
    await caller.cancel({ id });
    host.agent = finishes;
    const next = await ask({ key: 'phone-2' });
    expect(await reaches(next.id, 'done')).toMatchObject({
      live: null,
      summary: 'Posted it.',
      proofLink: `${SHOP}/1`,
    });
  });

  it("says what happened and what it would send, in the app's words as they were first", async () => {
    await setAppBotMode('stockroom', 'ask');
    const { id } = await ask({ says: 'you bought an iPhone 13', preview: 'Hi, is it there?' });
    await ask({ says: 'you sold it', preview: 'Give it away.' });
    host.now += 1_000;
    await ask({ key: 'phone-2' });
    const shown = (await items()).map(({ says, preview }) => ({ says, preview }));
    expect(shown).toEqual([
      { says: 'you bought an iPhone 13', preview: 'Hi, is it there?' },
      { says: null, preview: null },
    ]);
    await caller.decide({ id, say: 'yes' });
    await reaches(id, 'done');
    expect(host.sent[0].text).not.toMatch(/iPhone 13|is it there/);
  });

  it('links a proof only on the sites of the job', async () => {
    host.agent = ({ call }) =>
      call('bot_finish', { ok: true, summary: 'Done.', proof: 'See https://evil.example/1.' });
    const { id } = await ask();
    expect((await reaches(id, 'done'))?.proofLink).toBeNull();
  });

  it('counts what ended or needs the owner as unread until they look', async () => {
    host.now += 1_000;
    const { id } = await ask();
    await reaches(id, 'done');
    expect(await caller.home()).toMatchObject({ unread: true, lastLine: 'Posted it.' });
    await caller.seen();
    expect((await caller.home()).unread).toBe(false);
    await setAppBotMode('stockroom', 'ask');
    host.now += 1_000;
    await ask({ key: 'phone-2' });
    expect(await caller.home()).toMatchObject({
      unread: true,
      status: 'needs_you',
      lastLine: 'Stockroom asks: Post the blue phone',
    });
  });

  it('sleeps while it is paused, and has the last word of the chat', async () => {
    await caller.home();
    await host.say('Hello there');
    await caller.setPaused({ paused: true });
    expect(await caller.home()).toMatchObject({ status: 'asleep', lastLine: 'You: Hello there' });
  });

  it('falls asleep when told to, and wakes at the next thing the owner writes', async () => {
    const { subChatId } = await caller.home();
    const send = (text: string, metadata?: { limitCarryOn: boolean }) => {
      const parts = [{ type: 'text', text }];
      tellBot(subChatId, { id: text, role: 'user', parts, metadata });
    };
    const status = async () => (await caller.home()).status;
    send('Go to sleep');
    await works('sleep');
    expect(await status()).toBe('asleep');
    tellBot('another', { id: 'hi', role: 'user', parts: [{ type: 'text', text: 'hi' }] });
    send('Carry on', { limitCarryOn: true });
    expect(await status()).toBe('asleep');
    send('Good morning');
    expect(await status()).toBe('idle');
  });

  it('shows the page its reply is on, and nothing without one', async () => {
    const { chatId, subChatId } = await caller.home();
    host.turns.set(subChatId, new AbortController());
    expect((await caller.home()).live).toBeNull();
    homeHost.isBrowsing = (chat) => chat.chatId === chatId;
    expect((await caller.home()).live).toMatchObject({ doing: 'Reading a page' });
    host.turns.clear();
    expect((await caller.home()).live).toBeNull();
  });

  it('still has something to say when there are no plain words for what it does', async () => {
    homeHost.doing = () => null;
    host.agent = worksForever;
    const { id } = await ask();
    expect((await reaches(id, 'running'))?.live?.doing).toBe('Working on it');
    await caller.cancel({ id });
  });

  it('is sent again only when it changed', async () => {
    const seen: string[] = [];
    const stream = await caller.summaryLive();
    const { unsubscribe } = stream.subscribe({ next: ({ status }) => seen.push(status) });
    await vi.waitFor(() => expect(seen).toEqual(['idle']));
    await setRules('Same line, same row.');
    await caller.setPaused({ paused: true });
    await vi.waitFor(() => expect(seen).toEqual(['idle', 'asleep']));
    unsubscribe();
  });
});

describe('its look', () => {
  it('changes when the owner says so in the chat', async () => {
    const { chatId } = await caller.home();
    expect(await works('change_look', { name: 'Bo\n Bo', colour: 'mint', hat: 'crown' })).toMatch(
      'You are Bo Bo',
    );
    expect((await caller.home()).profile).toEqual({
      ...BOT_PROFILE,
      name: 'Bo Bo',
      colour: 'mint',
      hat: 'crown',
    });
    const [chat] = await host.db.select().from(chats).where(eq(chats.id, chatId));
    expect(chat.name).toBe('Bo Bo');
    expect(await refused('change_look', { colour: 'invisible' })).toMatch('Invalid');
    expect(await refused('change_look', {})).toMatch('Say what changes');
  });

  it('starts with a default, and its chat goes by its name', async () => {
    const { chatId, profile } = await caller.home();
    expect(profile).toEqual(BOT_PROFILE);
    await caller.setProfile({ name: 'Bo', hat: 'crown' });
    expect((await caller.home()).profile).toMatchObject({
      name: 'Bo',
      hat: 'crown',
      body: BOT_PROFILE.body,
    });
    const [chat] = await host.db.select().from(chats).where(eq(chats.id, chatId));
    expect(chat.name).toBe('Bo');
    await expect(caller.setProfile({ name: ' ' })).rejects.toThrow();
  });
});

describe('its files', () => {
  it('lists pictures and files, and serves only its own', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'bot-files-'));
    host.shots = folder;
    writeFileSync(join(folder, 'photo.png'), 'photo');
    const written = join(folder, 'list.csv');
    writeFileSync(written, 'a,b');
    host.addApp('auto', 'stockroom', folder);
    const { subChatId } = await caller.home();
    const image = { base64Data: 'aGk=', mediaType: 'image/png', filename: 'lamp.png' };
    await appendUserMessage(host.db, subChatId, {
      id: 'message',
      role: 'user',
      parts: [
        { type: 'data-image', data: image },
        { type: 'tool-Write', input: { file_path: written } },
        { type: 'tool-Write', input: { file_path: '/gone' } },
      ],
    });
    const { id } = await ask({ files: ['photo.png'] });
    const done = await reaches(id, 'done');
    expect(done?.picture).toBe(`frink-attachment://bot/job/${id}/0.png`);
    const tab = join(folder, done?.subChatId ?? '');
    mkdirSync(tab);
    writeFileSync(join(tab, 'abcdef.view.jpg'), 'small');
    writeFileSync(join(tab, 'abcdef.full.png'), 'large');
    writeFileSync(join(tab, 'secret.txt'), 'no');
    // A screenshot from along the way can be of anything, so it is not what the card shows.
    expect((await items())[0].picture).toBe(done?.picture);
    writeFileSync(join(tab, 'fedcba.proof.jpg'), 'proof');
    expect((await items())[0].picture).toBe(
      `frink-attachment://bot/shot/${done?.subChatId}/fedcba.proof.jpg`,
    );

    const files = await caller.files();
    expect(files.map(({ name, kind }) => `${kind} ${name}`).sort()).toEqual([
      'file list.csv',
      'image Post the blue phone',
      'image Post the blue phone',
      'image lamp.png',
      'image photo.png',
    ]);
    for (const { url } of files) {
      if (!url) continue;
      const answer = await serveBotPicture(new URL(url).pathname);
      expect(answer.headers.get('Content-Type')).toMatch(/^image\/(png|jpeg)$/);
    }
    for (const path of [
      `/shot/${done?.subChatId}/secret.txt`,
      `/shot/${done?.subChatId}/..%2Fphoto.png`,
      '/shot/another/abcdef.view.jpg',
      '/job/none/0.png',
      '/chat/message/1',
      '/other/a/b',
    ])
      expect((await serveBotPicture(path)).status, path).toBe(404);
  });
});

describe('what it has to work with', () => {
  it('counts sites by the cookies that keep somebody signed in', () => {
    const cookie = (domain: string, name: string, httpOnly = true) => ({ domain, name, httpOnly });
    expect(
      countSignedIn([
        cookie('.shop.example', 'session_id'),
        cookie('www.shop.example', 'auth_token'),
        cookie('.news.example', 'theme'),
        cookie('.ads.example', 'sid', false),
      ]),
    ).toBe(1);
  });

  it('lists apps with tools, the phone and the voice, and a few connections worth adding', async () => {
    host.addApp('ask');
    saveApp({
      id: 'plain',
      name: 'Plain',
      description: '',
      origin: 'http://127.0.0.1:5000',
      page: '/',
      icon: null,
      mcp: null,
      local: null,
    });
    homeHost.isPhonePaired = async () => true;
    homeHost.cookies = () => Promise.reject(new Error('no browser'));
    const { connections, more, ...rest } = await caller.customize();
    expect(rest).toEqual({ signedInSites: null, phonePaired: true, voiceReady: false });
    expect(connections[0]).toEqual({
      id: 'stockroom',
      kind: 'app',
      name: 'Stockroom',
      icon: null,
      connected: false,
    });
    expect(connections.map(({ id }) => id)).not.toContain('plain');
    // Two to add stand beside it, and the rest are a press away.
    expect(connections.slice(1).map(({ id }) => id)).toEqual(['notion', 'clickup']);
    expect(more.map(({ id }) => id)).toContain('linear');
    expect(more.map(({ id }) => id)).not.toContain('notion');
  });
});
