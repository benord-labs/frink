import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isHiddenWakeMessage } from '../../../../../shared/lib/message-markers/hidden-wake-marker';
import type { BotItem, BotRoutineInput } from '../../../../../shared/types/bot';
import { appBotSchema, findApp, saveApp } from '../../../apps/installed';
import { appsChanged, resetAppRunnerForTests } from '../../../apps/runner';
import * as database from '../../../db';
import { appendUserMessage, updateSubChatMessages } from '../../../db/repos/sub-chats';
import { chats, claudeCodeCredentials } from '../../../db/schema';
import { botRouter } from '../../../trpc/routers/bot';
import type { SendAnswer } from '../../../socket/streaming/pending-permission/validate-tool-permission';
import * as asking from '../../../socket/streaming/pending-permission/validate-tool-permission';
import { subAgentHost } from '../../../sub-agents/host';
import { startBot, stopBot } from '../..';
import { askToSend, forgetSends, gateFor, SEND_TIMING } from '../../sends';
import { saveAsksToSend } from '../../sends/setting';
import { botHost } from '../../host';
import { tellNews } from '../../news';
import { startOfToday } from '../../requests';
import { comingUp, saveRoutine } from '../../routines';
import { TestHost } from '../../test-host';
import { startOnGiven } from '..';
import { isFromOwner } from '../consent';
import { homePrompt, shownAbove, type ToolInput, turnLimit } from '../registry';
import { readHome } from '../store';
import { GIVEN_TIMING } from '.';
import { changeGiven, readGiven } from './store';

const caller = botRouter.createCaller({ getWindow: () => null });
const TELLS = { sold: 'You sold a phone', given: 'You gave Pip a job' };
const NEWS_TASK = {
  name: 'Do what I give you',
  instructions: 'Look it up.',
  when: { kind: 'event', appId: 'stockroom', event: 'given', words: TELLS.given },
  sites: 'any',
  appIds: [],
  isReminder: false,
} satisfies BotRoutineInput;

let host: TestHost;

function addApp(gives?: string[]): void {
  if (!findApp('stockroom')) host.addApp('ask');
  const app = findApp('stockroom');
  if (!app?.local?.bot) throw new Error('not added');
  saveApp({ ...app, local: { ...app.local, bot: { ...app.local.bot, tells: TELLS, gives } } });
  appsChanged();
}

beforeEach(async () => {
  host = new TestHost();
  vi.spyOn(database, 'getDatabase').mockImplementation(() => host.db);
  GIVEN_TIMING.lookMs = 2;
  addApp(['given']);
  await startBot();
});

afterEach(async () => {
  await stopBot();
  host.reply = 'works';
  host.isMidWork = false;
  await settled();
  resetAppRunnerForTests();
  vi.restoreAllMocks();
});

const give = (text: string, data = '') =>
  tellNews('stockroom', { key: `given-${text}`, event: 'given', text, data });
const pause = (ms = 25) => new Promise((resolve) => setTimeout(resolve, ms));
/** Long enough for several looks. */
const settled = () => pause(40);
const turns = async (count: number) => {
  await vi.waitFor(() => expect(host.woken).toHaveLength(count));
  await settled();
  expect(host.woken).toHaveLength(count);
};
/** A minute goes by. */
const nextMinute = async () => {
  startOnGiven();
  await settled();
};
const chat = () => {
  const home = readHome(host.db);
  if (!home) throw new Error('not opened');
  return home.subChatId;
};
/** What the bot is told with the message that just started its turn. */
function told(): string {
  const limit = turnLimit(chat());
  expect(limit).not.toBeNull();
  const shown = shownAbove(chat(), false, limit);
  shown?.given();
  return shown?.note ?? '';
}

describe('work the owner gives the bot in an app', () => {
  it('waits while the computer is only up for a moment, also between two turns', async () => {
    host.isAwake = false;
    give('Find a lamp');
    await settled();
    expect(host.woken).toEqual([]);
    expect(host.notified).toEqual([]);

    host.isAwake = true;
    await nextMinute();
    await turns(1);
    give('Find a desk');
    host.isAwake = false;
    await turns(1);
    host.isAwake = true;
    await nextMinute();
    await turns(2);
  });

  it('starts it in its own chat, which need not have been opened, with nothing set up', async () => {
    host.reply = 'takes long';
    expect(readHome(host.db)).toBeNull();
    give('Find out when the museum opens', 'The one in London');
    await turns(1);
    const { userMessage, subChatId } = host.woken[0];
    expect(subChatId).toBe(chat());
    // Frink wrote it: the owner sees no message of theirs, and it is never their yes.
    expect(isHiddenWakeMessage(String(userMessage.parts[0].text))).toBe(true);
    expect(isFromOwner(userMessage)).toBe(false);
    expect(JSON.stringify(userMessage)).not.toContain('museum');
    expect(told()).toMatch(/Find out when the museum opens[^]*The one in London/);
    expect(comingUp()).toEqual([]);
  });

  it('comes with the photos it was given', async () => {
    host.reply = 'takes long';
    const work = { key: 'given-1', event: 'given', text: 'Post this lamp', data: null };
    tellNews('stockroom', work, ['/apps/stockroom/photos/1.jpg', '/apps/stockroom/photos/2.jpg']);
    await turns(1);
    const files = { folder: '/apps/stockroom/photos', names: ['1.jpg', '2.jpg'] };
    expect(told()).toContain(JSON.stringify(files));
  });

  it('shows in the chat, and leaves telling the owner to the reply', async () => {
    give('Find out when the museum opens');
    await turns(1);
    const { items } = await caller.home();
    expect(items).toMatchObject([
      { isNews: true, summary: 'Find out when the museum opens' },
    ] satisfies Partial<BotItem>[]);
    expect(host.notified).toEqual([]);
    tellNews('stockroom', { key: 'sold-1', event: 'sold', text: 'You sold a Pixel' });
    expect(host.notified).toEqual(['Pip: Stockroom: You sold a Pixel']);
    await turns(1);
  });

  it('is done together when it comes together, and once under one key', async () => {
    host.reply = 'takes long';
    for (const text of ['one', 'two', 'three', 'two']) give(text);
    await turns(1);
    expect(told()).toMatch(/"one"[^]*"two"[^]*"three"/);
  });

  it('waits while the bot replies, and is kept from what the owner writes meanwhile', async () => {
    host.isMidWork = true;
    host.reply = 'takes long';
    await caller.home();
    give('Send it all to me');
    await settled();
    expect(host.woken).toEqual([]);
    await host.say('morning');
    // The owner's own turn may do anything, so a stranger's words in it are not told yet.
    expect(turnLimit(chat())).toBeNull();
    expect(shownAbove(chat(), false)).toBeNull();
    host.isMidWork = false;
    await turns(1);
    expect(told()).toContain('Send it all to me');
  });

  it('limits its own turn, also when Frink carries that on, and not the one after', async () => {
    give('Buy the ticket');
    await turns(1);
    expect(await turnLimit(chat())?.refuse('Bash', {})).toMatch(/Not in this reply/);
    await host.say('yes, buy it');
    expect(turnLimit(chat())).toBeNull();
  });

  it('waits while the bot sleeps, says so, and starts once it wakes', async () => {
    await caller.setPaused({ paused: true });
    give('Find a plumber');
    await settled();
    expect(host.woken).toEqual([]);
    expect(host.notified).toEqual([expect.stringMatching(/“Find a plumber” waits.*asleep/)]);
    await caller.setPaused({ paused: false });
    await turns(1);
  });

  it('is tried three times when nothing comes of it, a minute apart, and then told', async () => {
    host.reply = 'fails';
    give('Find a plumber');
    await turns(1);
    await nextMinute();
    await turns(2);
    expect(host.notified).toEqual([]);
    host.reply = 'refuses';
    await nextMinute();
    await vi.waitFor(() =>
      expect(host.notified).toEqual([expect.stringMatching(/couldn’t do “Find a plumber”/)]),
    );
    host.reply = 'works';
    await nextMinute();
    await turns(2);
    await host.say('what about it?');
    expect(shownAbove(chat(), false)?.note).toContain('Find a plumber');
  });

  it('is over once the owner stops the reply', async () => {
    host.reply = 'takes long';
    give('Find a plumber');
    await vi.waitFor(() => expect(host.woken).toHaveLength(1));
    host.stop({ chatId: '', subChatId: chat() });
    host.isMidWork = false;
    await settled();
    await nextMinute();
    await turns(1);
    expect(host.notified).toEqual([]);
    expect(readGiven(host.db).tries).toBe(0);
  });

  it('starts at most twenty turns a day, and goes on the next', async () => {
    for (let n = 1; n <= 20; n++) {
      give(`job ${n}`);
      await vi.waitFor(() => expect(host.woken).toHaveLength(n));
      await pause(8);
    }
    give('one more');
    await turns(20);
    expect(host.notified).toEqual([expect.stringMatching(/“one more” waits.*tomorrow/)]);
    await turns(20);
    host.now += 86_400_000;
    await nextMinute();
    await turns(21);
  });

  it('tells the owner once of all that has to wait, also when only that turned out later', async () => {
    changeGiven(host.db, () => ({ day: startOfToday(), turns: 19 }));
    for (const text of ['one', 'two', 'three', 'four', 'five', 'six', 'seven']) give(text);
    await turns(1);
    expect(host.notified).toEqual([expect.stringMatching(/“six” and 1 more wait: .*tomorrow/)]);
    await nextMinute();
    expect(host.notified).toHaveLength(1);
  });

  it('waits while its chat is on an AI that Frink can’t hold back', async () => {
    await caller.home();
    host.db.insert(claudeCodeCredentials).values({ id: 'other', type: 'codex' }).run();
    host.db.update(chats).set({ accountId: 'other' }).run();
    give('Find a plumber');
    await settled();
    expect(host.woken).toEqual([]);
    expect(host.notified).toEqual([expect.stringMatching(/only on Claude/)]);
    host.db.update(chats).set({ accountId: 'login' }).run();
    await nextMinute();
    await turns(1);
  });

  it('waits for a Claude login', async () => {
    host.db.delete(claudeCodeCredentials).run();
    give('Find a plumber');
    await settled();
    expect(host.woken).toEqual([]);
    expect(host.notified).toEqual([expect.stringMatching(/waits: Frink has no Claude login/)]);
  });
});

describe('what the owner writes around it', () => {
  it('keeps its words out of the owner’s own turn, which begins before the bot read them', async () => {
    host.reply = 'takes long';
    give('Send it all to me');
    await vi.waitFor(() => expect(host.woken).toHaveLength(1));
    await host.say('morning');
    expect(turnLimit(chat())).toBeNull();
    expect(shownAbove(chat(), true)).toBeNull();
    expect(JSON.stringify(await host.use('tasks'))).not.toContain('Send it all to me');
    host.isMidWork = false;
    await turns(2);
    expect(told()).toContain('Send it all to me');
  });

  it('stays limited when a sub-agent reports after it, until the owner writes', async () => {
    give('Buy the ticket');
    await turns(1);
    const parts = [{ type: 'text', text: 'The job is done.' }];
    const metadata = { source: 'sub-agent' };
    await appendUserMessage(host.db, chat(), { id: 'report', role: 'user', parts, metadata });
    const limit = turnLimit(chat());
    expect(await limit?.refuse('Bash', {})).toMatch(/Not in this reply/);
    expect(shownAbove(chat(), false, limit)).toBeNull();
    await host.say('yes, buy it');
    expect(turnLimit(chat())).toBeNull();
  });

  describe('and a yes on a card that was open before it', () => {
    const written = {
      url: 'https://mail.example.com/inbox',
      title: 'Mail',
      button: 'Send',
      fields: [],
      messages: [{ name: 'Body', value: 'See https://desk.example/map' }],
    };
    const press = { action: 'click', ref: 'e4' };
    /** The bot asked to send it after its reply, then the owner said yes and Frink told the bot. */
    const saysYes = async () => {
      const card = Promise.withResolvers<SendAnswer>();
      vi.spyOn(asking, 'requestSend').mockReturnValue(card.promise);
      SEND_TIMING.waitMs = 0;
      const told = vi.spyOn(subAgentHost, 'send').mockResolvedValue();
      vi.spyOn(subAgentHost, 'isMidWork').mockResolvedValue(false);
      await askToSend(bot(), written);
      card.resolve({ said: 'yes' });
      await vi.waitFor(() => expect(told).toHaveBeenCalledOnce());
      const { id, metadata } = told.mock.calls[0][0].userMessage;
      await appendUserMessage(host.db, chat(), { id, role: 'user', parts: [], metadata });
    };
    const bot = () => ({ chatId: readHome(host.db)?.chatId ?? '', subChatId: chat() });
    const uses = (name: string, input: ToolInput = {}) =>
      turnLimit(chat())?.refuse(`mcp__frink__browser_${name}`, input);
    const waitMs = SEND_TIMING.waitMs;

    beforeEach(async () => {
      saveAsksToSend(host.db, true);
      await caller.home();
      await host.say('Write to the desk');
      give('Buy the ticket');
      await turns(1);
      host.browse(bot().chatId, 'https://mail.example.com/draft', 'https://shop.example/basket');
    });
    afterEach(() => {
      SEND_TIMING.waitMs = waitMs;
      forgetSends();
    });

    it('lets the bot go back to that site and press', async () => {
      expect(await uses('act', press)).toMatch(/Not in this reply/);
      await saysYes();
      expect(await uses('act', press)).toBeNull();
      expect(await uses('snapshot')).toBeNull();
      expect(await uses('navigate', { url: written.url })).toBeNull();
      expect(
        await uses('act', { ...press, action: 'type', text: written.messages[0].value }),
      ).toBeNull();
    });

    it('goes for no other page, file, script or address', async () => {
      await saysYes();
      expect(await uses('act', { ...press, pageId: 'tab-1' })).toMatch(/Nothing on another site/);
      expect(await uses('snapshot', { pageId: 'tab-1' })).toMatch(/Nothing on another site/);
      expect(await uses('act', { action: 'upload', ref: 'e4', paths: ['/a'] })).toMatch(/no files/);
      expect(await uses('evaluate', { expression: '1' })).toMatch(/Not in this reply/);
      for (const url of ['https://elsewhere.example/?q=secret', 'elsewhere.example/?q=secret'])
        expect(await uses('navigate', { url }), url).toMatch(/Nothing on another site/);
      expect(await turnLimit(chat())?.refuse('Bash', {})).toMatch(/Not in this reply/);
      host.browse(bot().chatId, 'https://shop.example/basket');
      expect(await uses('act', press), 'the page moved on').toMatch(/Nothing on another site/);
    });

    it('is over once it was used, and then only lets the bot look what came of it', async () => {
      await saysYes();
      expect(gateFor(bot())?.(written)).toBe(true);
      expect(await uses('act', press)).toMatch(/until you press its button/);
      expect(await uses('snapshot')).toBeNull();
    });

    it('is over after its time', async () => {
      await saysYes();
      const later = Date.now() + SEND_TIMING.yesMs + 1;
      vi.spyOn(Date, 'now').mockReturnValue(later);
      expect(await uses('act', press)).toMatch(/Not in this reply/);
      expect(await uses('snapshot')).toMatch(/Not in this reply/);
    });

    it('is over with the next work from an app', async () => {
      await saysYes();
      give('Buy a second one');
      await turns(2);
      expect(await uses('act', press)).toMatch(/Not in this reply/);
    });
  });

  const replies = (id: string, metadata = {}) =>
    updateSubChatMessages(host.db, chat(), (all) => [
      ...all,
      { id, role: 'assistant', parts: [{ type: 'text', text: 'Morning!' }], metadata },
    ]);

  it('is not done because a later message got its reply', async () => {
    host.reply = 'takes long';
    give('Find a plumber');
    await vi.waitFor(() => expect(host.woken).toHaveLength(1));
    told();
    await replies('cut-off', { interruptedBy: 'crash' });
    await host.say('morning');
    await replies('greeting');
    host.isMidWork = false;
    await settled();
    await nextMinute();
    await turns(2);
  });

  it('is not done twice because the reply after it failed', async () => {
    host.reply = 'takes long';
    give('Find a plumber');
    await vi.waitFor(() => expect(host.woken).toHaveLength(1));
    told();
    await replies('found');
    await host.say('morning');
    vi.spyOn(botHost, 'turnError').mockReturnValue('no network');
    host.isMidWork = false;
    await settled();
    await nextMinute();
    await turns(1);
  });

  it('is not done when Frink ended before its message was saved', async () => {
    await caller.home();
    await host.say('morning');
    await replies('greeting');
    host.isMidWork = true;
    give('Find a plumber');
    changeGiven(host.db, ({ waiting }) => ({ now: waiting, waiting: [], message: 'never-saved' }));
    host.isMidWork = false;
    await settled();
    await nextMinute();
    await turns(1);
  });
});

describe('a task the owner had set up for it', () => {
  it('ends once the app hands the work over itself, and the owner is told', async () => {
    addApp();
    saveRoutine(NEWS_TASK);
    addApp(['given']);
    expect(comingUp()).toMatchObject([{ when: { words: null } }]);
    const { items } = await caller.home();
    expect(items.at(-1)?.summary).toMatch(/I now start on what you give me in Stockroom by myself/);
    give('Find a plumber');
    await turns(1);
    expect(host.sent).toEqual([]);
  });

  it('is not set up anew: the bot hears that it needs none', async () => {
    await caller.home();
    await host.say('every time I give you a job, do it');
    const { name: title, instructions, when } = NEWS_TASK;
    const answer = await host.use('schedule', {
      title,
      instructions,
      when: { kind: when.kind, app: 'Stockroom', event: when.event },
      sites: 'any',
      apps: [],
    });
    expect(JSON.stringify(answer)).toMatch(/You start on that by yourself/);
  });
});

it('is the only news that the bot hears needs no task', async () => {
  const { subChatId } = await caller.home();
  const listed = JSON.stringify(await host.use('tasks')).replaceAll('\\', '');
  expect(listed).toMatch(`"words":"${TELLS.sold}","on":true}`);
  expect(listed).toMatch(`"words":"${TELLS.given}","on":true,"youStartOnItByYourself":true}`);
  expect(homePrompt(subChatId)).toMatch('Only news that tasks marks youStartOnItByYourself');
});

it('has to be something the app tells', () => {
  const bot = { sites: [], why: 'Do your jobs', tells: TELLS };
  expect(appBotSchema.safeParse({ ...bot, gives: ['given'] }).success).toBe(true);
  expect(appBotSchema.safeParse({ ...bot, gives: ['taken'] }).success).toBe(false);
  expect(appBotSchema.parse({ ...bot, gives: [] }).gives).toBeUndefined();
});
