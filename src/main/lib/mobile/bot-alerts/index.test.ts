import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BotJobState, BotRoutineInput } from '../../../../shared/types/bot';
import { resetAppRunnerForTests } from '../../apps/runner';
import { markSeen, setProfile, startBot, stopBot } from '../../bot';
import { setHomeTools } from '../../bot/home/registry';
import { readHome } from '../../bot/home/store';
import { requestJob } from '../../bot/requests';
import { checkRoutines, saveRoutine } from '../../bot/routines';
import { BOT_TIMING } from '../../bot/runner';
import { resetBotScopesForTests } from '../../bot/scope';
import { type AgentTurn, SHOP, TestHost } from '../../bot/test-host';
import { insertJob, jobsIn, savePaused } from '../../bot/store';
import * as database from '../../db';
import { executeMobileRequest } from '../domain-api';
import type { Alert } from '../notifications';
import { inBotName, watchBotNews } from '.';

const DEFAULT_TIMING = { ...BOT_TIMING };
const AWAY = { inView: true, away: true, idle: 600 };
const AT_COMPUTER = { inView: true, away: false, idle: 0 };
/** They went on to another app, or out of the door. */
const JUST_LEFT = { inView: false, away: true, idle: 5 };

let host: TestHost;
let news: ReturnType<typeof watchBotNews>;
/** Each test is on a day of its own, as when a phone last looked outlives one. */
let day = 0;

beforeEach(async () => {
  host = new TestHost();
  host.now += ++day * 86_400_000;
  vi.spyOn(database, 'getDatabase').mockImplementation(() => host.db);
  Object.assign(BOT_TIMING, DEFAULT_TIMING, { pollMs: 1 });
  await startBot();
  host.addApp('ask');
  news = watchBotNews();
});

afterEach(async () => {
  await stopBot();
  for (const turn of host.turns.values()) turn.abort();
  setHomeTools(null);
  resetAppRunnerForTests();
  resetBotScopesForTests();
  vi.restoreAllMocks();
});

const SECRET = 'Post the blue phone';
const ask = (key = 'phone-1') =>
  requestJob('stockroom', {
    key,
    title: SECRET,
    instructions: 'Post it.',
    preview: SECRET,
    tools: [],
    sites: [SHOP],
    files: [],
  });

/** Sets up something for a minute from now, and lets that minute come. */
function comesDue(task: Partial<BotRoutineInput>): void {
  saveRoutine({
    name: SECRET,
    instructions: SECRET,
    when: { kind: 'once', at: host.now + 60_000 },
    sites: 'any',
    appIds: [],
    isReminder: false,
    ...task,
  });
  host.now += 60_000;
  checkRoutines();
}

/** The looks after something happened: what was new must still be there at the second. */
async function looks(at = AWAY): Promise<Alert[]> {
  host.now += 5_000;
  const first = await news.look(at);
  host.now += 5_000;
  return [...first, ...(await news.look(at))];
}
const ends = (state: BotJobState, count = 1) =>
  vi.waitFor(() => expect(jobsIn(host.db, [state])).toHaveLength(count));

describe('the bot’s alerts', () => {
  it('ask for a yes in its name, keep the words here, and open its chat', async () => {
    await news.look(AWAY);
    setProfile({ name: 'Momo' });
    const { id } = await ask();
    const alerts = await looks();
    // Never opened before, so its chat was made to have something to open.
    const home = readHome(host.db);
    expect(alerts).toEqual([
      {
        title: 'Momo',
        body: 'Can I get a quick yes?',
        urgent: true,
        collapseId: home?.chatId,
        data: { type: 'needs-you', ...home, botItem: id },
      },
    ]);
    expect(JSON.stringify(alerts)).not.toMatch(/blue|Stockroom|shop/i);
    expect(await looks()).toEqual([]);
  });

  it('leave an app’s news in the chat while the bot sleeps, also once it wakes', async () => {
    await news.look(AWAY);
    savePaused(host.db, true);
    insertJob(host.db, {
      sourceKind: 'app',
      sourceId: 'stockroom',
      sourceName: 'Stockroom',
      key: 'frink-news:lamp',
      title: 'You bought a lamp',
      instructions: 'bought',
      data: null,
      apps: [],
      sites: [],
      files: [],
      state: 'done',
      summary: SECRET,
      createdAt: host.now,
      endedAt: host.now,
    });
    expect(await looks()).toEqual([]);
    savePaused(host.db, false);
    expect(await looks()).toEqual([]);
  });

  it('leave out what already waited, and what was answered at once', async () => {
    await ask();
    await news.look(AWAY);
    expect(await looks()).toEqual([]);
    const { id } = await ask('phone-2');
    await news.look(AWAY);
    await executeMobileRequest({ type: 'botDecide', id, say: 'no' });
    expect(await looks()).toEqual([]);
  });

  it('tell a reminder, a result and a failure', async () => {
    await news.look(AWAY);
    comesDue({ isReminder: true });
    expect(await looks()).toMatchObject([{ body: 'Here’s your reminder.', urgent: true }]);
    comesDue({});
    await ends('done', 2);
    expect(await looks()).toMatchObject([
      { body: 'I have something for you.', urgent: false, data: { type: 'session-completed' } },
    ]);
    host.agent = ({ call }: AgentTurn) => call('bot_finish', { ok: false, summary: 'No luck.' });
    comesDue({});
    await ends('failed');
    expect(await looks()).toMatchObject([{ body: 'Something didn’t work out.' }]);
  });

  it('say that someone waits, not that it is a reminder of theirs', async () => {
    host.addApp('auto');
    await news.look(AWAY);
    const done = { ok: true, summary: 'No news.', nothingNew: true, alsoSaw: SECRET };
    host.agent = async ({ call }: AgentTurn) => void (await call('bot_finish', done));
    await ask();
    await ends('done', 2);
    expect(await looks()).toMatchObject([{ body: 'Someone is waiting for you.', urgent: true }]);
  });

  it('say nothing of an app’s job that went well', async () => {
    host.addApp('auto');
    await news.look(AWAY);
    await ask();
    await ends('done');
    expect(await looks()).toEqual([]);
  });

  it('say so when a page needs them, and do not answer for them', async () => {
    host.addApp('auto');
    host.agent = ({ call }: AgentTurn) =>
      call('bot_ask', { question: 'Sign in to the shop.', kind: 'sign_in' });
    await news.look(AWAY);
    await ask();
    await ends('needs_you');
    expect(await looks()).toMatchObject([
      { body: 'I need you at the computer for a moment.', data: { type: 'needs-you' } },
    ]);
  });

  it('wait while the owner is at the computer, and drop what they saw there', async () => {
    await news.look(AT_COMPUTER);
    comesDue({ isReminder: true });
    expect(await looks(AT_COMPUTER)).toEqual([]);
    await executeMobileRequest({ type: 'botHome' });
    markSeen();
    host.now += 1;
    // They left at once: there was input after it came.
    expect(await looks(JUST_LEFT)).toEqual([]);
  });

  it('do not come for what the computer told somebody at it, hours after', async () => {
    await news.look(AT_COMPUTER);
    comesDue({ isReminder: true });
    expect(host.notified).toHaveLength(1);
    // Its chat is never opened.
    for (let hour = 0; hour < 3; hour++) {
      host.now += 3_600_000;
      expect(await looks(AT_COMPUTER)).toEqual([]);
    }
    expect(await looks(JUST_LEFT)).toEqual([]);
    expect(await looks()).toEqual([]);
  });

  it('come for what Frink showed after they had left', async () => {
    await news.look(AT_COMPUTER);
    comesDue({ isReminder: true });
    // In view, but the last input was a moment before it came.
    expect(await looks({ inView: true, away: false, idle: 60 })).toEqual([]);
    host.now += 60_000;
    expect(await looks({ inView: true, away: true, idle: 130 })).toHaveLength(1);
  });

  it('come for an ask that still stands when they leave', async () => {
    await news.look(AT_COMPUTER);
    await ask();
    expect(await looks(AT_COMPUTER)).toEqual([]);
    expect(await looks(JUST_LEFT)).toMatchObject([{ body: 'Can I get a quick yes?' }]);
  });

  it('come when its chat is open on a computer nobody is at', async () => {
    await news.look(AWAY);
    comesDue({ isReminder: true });
    markSeen();
    expect(await looks()).toHaveLength(1);
  });

  it('do not come for what the phone itself shows', async () => {
    await news.look(AWAY);
    await ask();
    host.now += 1;
    await executeMobileRequest({ type: 'botSeen' });
    expect(await looks()).toEqual([]);
  });

  it('come once for many things at a time', async () => {
    await news.look(AWAY);
    await ask('phone-1');
    host.now += 1;
    const { id } = await ask('phone-2');
    comesDue({ isReminder: true });
    comesDue({});
    await ends('done', 2);
    expect(await looks()).toMatchObject([
      { body: 'I need you for a few things.', urgent: true, data: { botItem: id } },
      // Urgent, as one of them is a reminder.
      { body: 'I have a few things for you.', urgent: true },
    ]);
    expect(await looks()).toEqual([]);
  });

  it('start over when alerts are turned on again', async () => {
    await news.look(AWAY);
    news.forget();
    await ask();
    expect(await looks()).toEqual([]);
  });
});

describe('its own chat', () => {
  const finished: Alert = {
    title: 'A chat finished',
    body: 'Open it to see the result.',
    urgent: false,
    collapseId: 'chat',
    data: { type: 'session-completed' },
  };

  it('goes by its name, and any other chat stays as it was', async () => {
    await executeMobileRequest({ type: 'botHome' });
    const chatId = readHome(host.db)?.chatId ?? '';
    expect(inBotName(finished, chatId)).toMatchObject({ title: 'Pip', body: 'I wrote back.' });
    expect(inBotName(finished, chatId, 'question')).toMatchObject({
      title: 'Pip',
      body: 'I have a question for you.',
    });
    expect(inBotName(finished, 'chat')).toBe(finished);
  });
});
