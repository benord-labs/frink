import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SEND_IT } from '../../../../shared/lib/bot/queue';
import type { Written } from '../../../../shared/lib/browser/written';
import type { BotRoutineInput } from '../../../../shared/types/bot';
import * as database from '../../db';
import { resetDocsLoader, setDocsLoader } from '../../permissions/v2/check';
import { resolveScopes } from '../../permissions/v2/scope-resolver';
import * as rules from '../../permissions/v2/store-local';
import {
  emitLiveChatEvent,
  OWNER_WROTE,
  TURN_SENT,
  TURN_STEERED,
  WAIT_OVER,
} from '../../socket/streaming/live-stream/events';
import { ruleForSend } from '../../socket/streaming/pending-permission/validate-tool-permission';
import { botRouter } from '../../trpc/routers/bot';
import { startBot, stopBot } from '..';
import { botHost } from '../host';
import { pendingJobs } from '../home/answers';
import { asCall } from '../home/own';
import { needsYes } from '../home/tools/refusal';
import { readerHost } from '../reader';
import { requestJob } from '../requests';
import { checkRoutines, comingUp, saveRoutine } from '../routines';
import { BOT_TIMING, startJobs } from '../runner';
import { resetBotScopesForTests } from '../scope';
import * as store from '../store';
import { type AgentTurn, finishes, SHOP, TestHost } from '../test-host';
import { askToSend, forgetSends, gateFor } from '.';
import { saveAsksToSend } from './setting';

// A task with the whole way a yes takes: the page, the question, the owner's answer and the next turn.

// oxlint-disable-next-line anti-slop/no-module-mocking -- Electron cannot run here
vi.mock('electron', () => ({
  app: { isPackaged: false, getPath: () => '/nowhere', getAppPath: () => '/nowhere' },
  ipcMain: { on: () => undefined, handle: () => undefined },
  BrowserWindow: { getAllWindows: () => [] },
}));

const caller = botRouter.createCaller({ getWindow: () => null });
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const realNow = Date.now.bind(Date);
const DEFAULT_TIMING = { ...BOT_TIMING };

let host: TestHost;
let passed: number;
let sent: string[];

beforeEach(async () => {
  host = new TestHost();
  passed = 0;
  sent = [];
  vi.spyOn(Date, 'now').mockImplementation(() => realNow() + passed);
  vi.spyOn(database, 'getDatabase').mockImplementation(() => host.db);
  setDocsLoader((request) => resolveScopes(host.db, request));
  Object.assign(BOT_TIMING, DEFAULT_TIMING, { pollMs: 1 });
  await startBot();
  saveAsksToSend(host.db, true);
});

afterEach(async () => {
  await stopBot();
  forgetSends();
  resetDocsLoader();
  resetBotScopesForTests();
  vi.restoreAllMocks();
});

const pass = (ms: number): void => {
  host.now += ms;
  passed += ms;
};
const TASK: BotRoutineInput = {
  name: 'Answer buyers',
  instructions: 'Answer Ana.',
  when: { kind: 'repeat', cron: '0 9 * * *' },
  sites: [SHOP],
  appIds: [],
  isReminder: false,
};
const starts = (task: Partial<BotRoutineInput> = {}): void => {
  saveRoutine({ ...TASK, ...task });
  pass(DAY_MS);
  checkRoutines();
};
const letter = (text: string, thread?: string): Written => ({
  url: `${SHOP}/inbox`,
  thread,
  title: 'Mail',
  button: 'Send',
  fields: [{ name: 'To', value: 'Ana' }],
  messages: [{ name: 'Body', value: text }],
});

/** Presses Send on a page with these words, as the browser does for it. */
async function press({ chatId, subChatId }: AgentTurn, words: Written): Promise<boolean> {
  const sender = { chatId, subChatId, projectPath: '/home' };
  const goes = () => gateFor(sender)?.(words) ?? true;
  if (!goes() && ((await askToSend(sender, words)) !== null || !goes())) return false;
  sent.push(words.messages[0].value);
  return true;
}
const mayGo = ({ chatId, subChatId }: AgentTurn, words: Written) =>
  gateFor({ chatId, subChatId })?.(words, true);

const asks = (
  turn: AgentTurn,
  question: string,
  more: { sendsHeld?: boolean; words?: string; to?: string } = {},
) => turn.call('bot_ask', { question, kind: 'question', ...more });
const asksForIt = (turn: AgentTurn) => asks(turn, 'May I send it?', { sendsHeld: true });

/** What the owner sees once it has stopped for the nth time. */
const question = (turns: number) =>
  vi.waitFor(() => {
    const [job] = store.shownJobs(host.db);
    expect([job.state, host.sent.length, host.turns.size]).toEqual(['needs_you', turns, 0]);
    return job;
  });
const over = () =>
  vi.waitFor(() => {
    const [job] = store.shownJobs(host.db);
    expect([job.state, host.turns.size]).toEqual(['done', 0]);
    return job;
  });
const pressYes = ({ id, preview }: store.BotJobRow) =>
  caller.answer({ id, text: SEND_IT, shown: preview ?? '' });

/** What the owner types in the bot's chat: it may wait in the queue there before the bot reads it. */
const typingIn = (subChatId: string) => ({
  queues: (wrote: string, id: string) => emitLiveChatEvent(OWNER_WROTE, { subChatId, wrote, id }),
  reads: async (wrote: string, id: string) => {
    emitLiveChatEvent(TURN_SENT, { subChatId, wrote, id });
    await host.say(wrote);
  },
});

describe('a yes', () => {
  it('to another question lets nothing go that was stopped before', async () => {
    const seen: unknown[] = [];
    host.agent = async (turn) => {
      if (host.sent.length > 1) {
        seen.push(mayGo(turn, letter('Friday?')));
        return finishes(turn);
      }
      await press(turn, letter('Friday?'));
      await asks(turn, 'Ana can only do Monday. Shall I offer that?', { sendsHeld: false });
    };
    starts();
    const { id, preview } = await question(1);
    expect(preview).toBeNull();
    await caller.answer({ id, text: 'yes' });
    await over();
    expect(seen).toEqual([false]);
  });

  it('always, to a site, lets this message and every later one there go unasked', async () => {
    host.agent = async (turn) => {
      const words = letter(host.sent.length > 2 ? 'Monday?' : 'Friday?');
      if (await press(turn, words)) return finishes(turn);
      await asksForIt(turn);
    };
    starts();
    const { id } = await question(1);
    const item = (await caller.home()).items.find((each) => each.id === id);
    if (!item?.always) throw new Error('The question offers no always.');
    expect(item.always.sites).toEqual([SHOP]);
    const wrongSite = { ...item.always, sites: ['https://else.example'] };
    const words = item.preview ?? '';
    await expect(caller.decide({ id, say: 'always', shown: wrongSite, words })).rejects.toThrow();
    // A screen that lags behind shows other words than those that wait.
    const old = { id, say: 'always', shown: item.always, words: 'Thursday?' } as const;
    await expect(caller.decide(old)).rejects.toThrow();
    expect(
      await ruleForSend({ chatId: '', subChatId: '', projectPath: '/home' }, letter('x')),
    ).toBe(null);
    await caller.decide({ id, say: 'always', shown: item.always, words });
    await over();
    pass(DAY_MS);
    checkRoutines();
    await vi.waitFor(() => expect(sent).toEqual(['Friday?', 'Monday?']));
  });

  it('always, that could not be saved, still sends this message and says so', async () => {
    host.agent = async (turn) => {
      if (await press(turn, letter('Friday?'))) return finishes(turn);
      await asksForIt(turn);
    };
    starts();
    const { id } = await question(1);
    const item = (await caller.home()).items.find((each) => each.id === id);
    if (!item?.always || !item.preview) throw new Error('The question offers no always.');
    vi.spyOn(rules, 'addUserRule').mockRejectedValueOnce(new Error('disk full'));
    await expect(
      caller.decide({ id, say: 'always', shown: item.always, words: item.preview }),
    ).rejects.toThrow('You will be asked again');
    await over();
    expect(sent).toEqual(['Friday?']);
  });

  it('that was not used is taken back by the next answer', async () => {
    const seen: unknown[] = [];
    host.agent = async (turn) => {
      if (host.sent.length === 1) {
        await press(turn, letter('Friday?'));
        return void (await asksForIt(turn));
      }
      seen.push(mayGo(turn, letter('Friday?')));
      if (host.sent.length === 3) return finishes(turn);
      await asks(turn, 'Ana wrote that it is sold. Send it still?');
    };
    starts();
    await pressYes(await question(1));
    const { id } = await question(2);
    await caller.answer({ id, text: 'No, leave it' });
    await over();
    expect(seen).toEqual([true, false]);
  });

  it('to one message leaves the yes to another as it was', async () => {
    const seen: unknown[] = [];
    host.agent = async (turn) => {
      const words = [letter('Friday?', '?with=ana'), letter('Monday?', '?with=bob')];
      const isMore = host.sent.length < 3;
      if (isMore) await press(turn, words[host.sent.length - 1]);
      if (isMore) return void (await asksForIt(turn));
      seen.push(...words.map((each) => mayGo(turn, each)));
      return finishes(turn);
    };
    starts();
    await pressYes(await question(1));
    await pressYes(await question(2));
    await over();
    expect(seen).toEqual([true, true]);
  });

  it('to new words ends the yes to the old ones in the same conversation', async () => {
    const seen: unknown[] = [];
    host.agent = async (turn) => {
      const words = [letter('Friday?'), letter('Monday?')];
      const isMore = host.sent.length < 3;
      if (isMore) await press(turn, words[host.sent.length - 1]);
      if (isMore) return void (await asksForIt(turn));
      seen.push(...words.map((each) => mayGo(turn, each)));
      return finishes(turn);
    };
    starts();
    await pressYes(await question(1));
    await pressYes(await question(2));
    await over();
    expect(seen).toEqual([false, true]);
  });

  it('is for one of two conversations with the same words', async () => {
    const seen: unknown[] = [];
    host.agent = async (turn) => {
      const both = [letter('Friday?', '?with=ana'), letter('Friday?', '?with=bob')];
      if (host.sent.length > 1) seen.push(both.map((each) => mayGo(turn, each)));
      if (host.sent.length === 3) return finishes(turn);
      await press(turn, both[host.sent.length - 1]);
      await asksForIt(turn);
    };
    starts();
    await pressYes(await question(1));
    await pressYes(await question(2));
    await over();
    expect(seen).toEqual([
      [true, false],
      [true, true],
    ]);
  });

  it('still counts when the usage limit holds the task up for hours', async () => {
    host.agent = async (turn) => {
      if (host.sent.length === 2) return;
      if (await press(turn, letter('Friday?'))) return finishes(turn);
      await asksForIt(turn);
    };
    starts();
    const job = await question(1);
    botHost.limitBeforeWork = () => ({ resetsAt: host.now + 3 * HOUR_MS });
    await pressYes(job);
    await vi.waitFor(() => {
      const [held] = store.shownJobs(host.db);
      expect([host.sent.length, held.state, held.preview]).toEqual([2, 'queued', job.preview]);
    });
    botHost.limitBeforeWork = () => null;
    pass(3 * HOUR_MS + 120_000);
    startJobs();
    await over();
    expect(sent).toEqual(['Friday?']);
  });

  it.each([
    ['went', 3, ['Friday?']],
    ['was taken back', 1, []],
  ])('lets nothing more go once its message %s', async (how, presses, expected) => {
    const { subChatId } = await caller.home();
    host.agent = async (turn) => {
      if (host.sent.length !== 2) {
        if (await press(turn, letter('Friday?'))) return finishes(turn);
        return void (await asksForIt(turn));
      }
      if (how !== 'went') emitLiveChatEvent(OWNER_WROTE, { subChatId, wrote: 'No, wait' });
      for (let n = 0; n < presses; n++) await press(turn, letter('Friday?'));
      botHost.limitBeforeWork = () => ({ resetsAt: host.now + HOUR_MS });
    };
    starts();
    await pressYes(await question(1));
    await vi.waitFor(() => {
      const [{ state }] = store.shownJobs(host.db);
      expect([state, host.sent.length, host.turns.size]).toEqual(['queued', 2, 0]);
    });
    botHost.limitBeforeWork = () => null;
    pass(HOUR_MS + 120_000);
    startJobs();
    await question(3);
    expect(sent).toEqual(expected);
  });
});

describe('the owner who changes their mind in the chat', () => {
  const openHome = async () => (await caller.home()).subChatId;

  it.each([
    ['before the task went on', TURN_SENT, 0],
    ['while the bot is busy, before the task went on', OWNER_WROTE, 0],
    ['while the task is on its way to press', TURN_SENT, 1],
    ['while the bot is busy and the task is on its way to press', OWNER_WROTE, 1],
  ])('gets nothing sent, %s', async (_when, channel, isRunning) => {
    const subChatId = await openHome();
    const changes = async () => {
      emitLiveChatEvent(channel, { subChatId, wrote: 'No, wait, don’t send that', id: 'm1' });
    };
    host.agent = async (turn) => {
      if (host.sent.length === 2 && isRunning) await changes();
      if (!(await press(turn, letter('Friday?')))) await asksForIt(turn);
    };
    starts();
    const job = await question(1);
    // Holds the answered task in the queue until the owner has written.
    await caller.setPaused({ paused: !isRunning });
    await pressYes(job);
    if (!isRunning) {
      await vi.waitFor(() => expect(store.shownJobs(host.db)[0].state).toBe('queued'));
      await changes();
      await caller.setPaused({ paused: false });
    }
    await vi.waitFor(() => {
      const [asked] = store.shownJobs(host.db);
      expect([asked.state, host.turns.size]).toEqual(['needs_you', 0]);
      expect(asked.preview).toContain('Friday?');
    });
    expect(sent).toEqual([]);
  });

  it('before the bot passed the yes on', async () => {
    await openHome();
    host.agent = async (turn) => {
      if (await press(turn, letter('Friday?'))) return finishes(turn);
      await asksForIt(turn);
    };
    starts();
    const { id } = await question(1);
    await host.say('yes');
    await host.say('no wait');
    expect((await host.use('answer', { id, reply: 'yes' })).isError).toBeFalsy();
    await question(2);
    expect(host.sent.at(-1)?.text).toContain('yes\nno wait');
    await host.say('yes');
    expect((await host.use('answer', { id, reply: 'yes' })).isError).toBeFalsy();
    await over();
    expect(sent).toEqual(['Friday?']);
  });

  it('passes on what they wrote while their change was read', async () => {
    await openHome();
    host.agent = async (turn) => {
      if (await press(turn, letter('Friday?'))) return finishes(turn);
      await asksForIt(turn);
    };
    starts();
    const { id } = await question(1);
    await host.say('Make it Monday');
    const { ask: read } = readerHost;
    vi.spyOn(readerHost, 'ask').mockImplementationOnce(async (...asked) => {
      await host.say('no wait, Tuesday');
      return read(...asked);
    });
    expect((await host.use('answer', { id, reply: 'Make it Monday' })).isError).toBeFalsy();
    await question(2);
    expect(host.sent.at(-1)?.text).toContain('Make it Monday\nno wait, Tuesday');
    expect(sent).toEqual([]);
  });

  it.each(['No, wait', 'No, leave it|ok, thanks', 'No, wait|yes'])(
    'before the bot passed the yes on, in words that still wait in its queue: %s',
    async (queued) => {
      const subChatId = await openHome();
      const says = async (wrote: string, id: string) => {
        emitLiveChatEvent(TURN_SENT, { subChatId, wrote, id });
        await host.say(wrote);
      };
      host.agent = async (turn) => {
        if (await press(turn, letter('Friday?'))) return finishes(turn);
        await asksForIt(turn);
      };
      starts();
      const { id } = await question(1);
      await says('yes', 'm0');
      const words = queued.split('|');
      for (const [n, wrote] of words.entries())
        emitLiveChatEvent(OWNER_WROTE, { subChatId, wrote, id: `q${n}` });
      const refusal = await host.use('answer', { id, reply: 'yes' });
      expect(refusal.isError).toBe(true);
      expect(JSON.stringify(refusal.content)).toContain('have not read yet');
      for (const [n, wrote] of words.entries()) await says(wrote, `q${n}`);
      await says('yes', 'm1');
      expect((await host.use('answer', { id, reply: 'yes' })).isError).toBeFalsy();
      await over();
      expect(sent).toEqual(['Friday?']);
    },
  );

  it.each(['the new words for a message', 'a message nobody had asked about yet'])(
    'lets nothing go when it was typed before the question, but waited in the queue: %s',
    async (what) => {
      const isChanged = what.startsWith('the new words');
      const subChatId = await openHome();
      const { queues, reads } = typingIn(subChatId);
      let text = 'Friday?';
      host.agent = async (turn) => {
        if (await press(turn, letter(text))) return finishes(turn);
        await asksForIt(turn);
      };
      if (!isChanged) queues('ok, thanks', 'q2');
      starts();
      const { id } = await question(1);
      if (isChanged) {
        text = 'Monday?';
        queues('Make it Monday', 'q1');
        queues('ok, thanks', 'q2');
        await reads('Make it Monday', 'q1');
        await host.use('answer', { id, reply: 'Make it Monday' });
        await question(2);
      }
      await reads('ok, thanks', 'q2');
      const refusal = await host.use('answer', { id, reply: 'ok, thanks' });
      expect(refusal.isError).toBe(true);
      expect(JSON.stringify(refusal.content)).toContain('before this was asked');
      expect(sent).toEqual([]);
      await reads('yes', 'm1');
      expect((await host.use('answer', { id, reply: 'yes' })).isError).toBeFalsy();
      await over();
      expect(sent).toEqual([text]);
    },
  );

  it('and then says yes to the running turn, which counts once it got there', async () => {
    const subChatId = await openHome();
    host.agent = async (turn) => {
      if (await press(turn, letter('Friday?'))) return finishes(turn);
      await asksForIt(turn);
    };
    starts();
    const { id } = await question(1);
    emitLiveChatEvent(OWNER_WROTE, { subChatId, wrote: 'Hang on' });
    emitLiveChatEvent(OWNER_WROTE, { subChatId, wrote: 'yes' });
    await host.say('yes');
    expect((await host.use('answer', { id, reply: 'yes' })).isError).toBe(true);
    emitLiveChatEvent(TURN_STEERED, { subChatId });
    expect((await host.use('answer', { id, reply: 'yes' })).isError).toBeFalsy();
    await over();
    expect(sent).toEqual(['Friday?']);
  });

  it('after a yes with more words, which the task hears too', async () => {
    await openHome();
    host.agent = async (turn) => {
      if (host.sent.length > 1) return finishes(turn);
      await press(turn, letter('Friday?'));
      await asksForIt(turn);
    };
    starts();
    const { id } = await question(1);
    await host.say('yes, cheers');
    await host.say('no wait');
    expect((await host.use('answer', { id, reply: 'yes' })).isError).toBeFalsy();
    await over();
    expect(sent).toEqual([]);
    expect(JSON.stringify(host.sent[1])).toMatch(/yes, cheers.*no wait/);
  });
});

describe('words of the owner that are not about their yes', () => {
  /** The yes is given while the task waits for its turn, and something happens before it goes on. */
  const goesOn = async (happens: () => void, typesFirst: () => void = () => undefined) => {
    host.agent = async (turn) => {
      if (await press(turn, letter('Friday?'))) return finishes(turn);
      await asksForIt(turn);
    };
    starts();
    const job = await question(1);
    typesFirst();
    await caller.setPaused({ paused: true });
    await pressYes(job);
    happens();
    await caller.setPaused({ paused: false });
    await vi.waitFor(() => expect([host.sent.length, host.turns.size]).toEqual([2, 0]));
    return sent;
  };

  it('leave it when they were typed before it and only now leave the queue', async () => {
    const { subChatId } = await caller.home();
    const words = { subChatId, wrote: 'And the weather tomorrow?', id: 'm1' };
    const went = await goesOn(
      () => emitLiveChatEvent(TURN_SENT, words),
      () => emitLiveChatEvent(OWNER_WROTE, words),
    );
    expect(went).toEqual(['Friday?']);
  });

  it('leave it when they are taken out of the queue after it', async () => {
    const { subChatId } = await caller.home();
    const went = await goesOn(
      () => emitLiveChatEvent(WAIT_OVER, { subChatId, id: 'm1' }),
      () => emitLiveChatEvent(OWNER_WROTE, { subChatId, wrote: 'Hm', id: 'm1' }),
    );
    expect(went).toEqual(['Friday?']);
  });

  it('leave it when an answer that no longer counted came before it', async () => {
    const { subChatId } = await caller.home();
    host.agent = async (turn) => {
      if (await press(turn, letter('Friday?'))) return finishes(turn);
      const [{ id }] = store.shownJobs(host.db);
      await expect(caller.answer({ id, text: 'Yes, both' })).rejects.toThrow();
      emitLiveChatEvent(OWNER_WROTE, { subChatId, wrote: 'And the weather tomorrow?', id: 'm1' });
      await asksForIt(turn);
    };
    starts();
    await pressYes(await question(1));
    await over();
    expect(sent).toEqual(['Friday?']);
  });

  it('leave it when a turn starts without any', async () => {
    const { subChatId } = await caller.home();
    expect(await goesOn(() => emitLiveChatEvent(TURN_SENT, { subChatId }))).toEqual(['Friday?']);
  });

  it('still start their turn when the database cannot be read just then', async () => {
    const { subChatId } = await caller.home();
    await goesOn(() => {
      vi.mocked(database.getDatabase).mockImplementationOnce(() => {
        throw new Error('database is locked');
      });
      expect(() =>
        emitLiveChatEvent(TURN_SENT, { subChatId, wrote: 'No, wait', id: 'm1' }),
      ).not.toThrow();
    });
  });
});

describe('one typed yes', () => {
  async function asksApp(key = 'phone-1', title = 'Post the blue phone'): Promise<void> {
    const job = { key, title, instructions: 'Post it for 120 pounds.' };
    await requestJob('stockroom', { ...job, tools: ['get_phone'], sites: [SHOP], files: [] });
    pass(60_000);
  }

  /** Two tasks that each wait with a message: to Ana, and behind it to Bob. */
  async function bothWait() {
    const { subChatId } = await caller.home();
    const names = new Map<string, string>();
    host.agent = async (turn) => {
      const name = names.get(turn.subChatId) ?? (names.size ? 'To Bob' : 'To Ana');
      names.set(turn.subChatId, name);
      if (await press(turn, letter(name))) return finishes(turn);
      await asksForIt(turn);
    };
    saveRoutine(TASK);
    saveRoutine({ ...TASK, name: 'Answer sellers', instructions: 'Answer Bob.' });
    pass(DAY_MS);
    checkRoutines();
    await vi.waitFor(() => expect([pendingJobs().length, host.turns.size]).toEqual([2, 0]));
    const [first, second] = pendingJobs();
    return { subChatId, first, second };
  }

  it('passes nothing on when a yes to the other message came while it was read', async () => {
    const { first, second } = await bothWait();
    await host.say('Make it Monday');
    const { ask: read } = readerHost;
    vi.spyOn(readerHost, 'ask').mockImplementationOnce(async (...asked) => {
      await pressYes(second);
      return read(...asked);
    });
    const turns = host.sent.length;
    expect((await host.use('answer', { id: first.id, reply: 'Make it Monday' })).isError).toBe(
      true,
    );
    await vi.waitFor(() => expect([sent, host.turns.size]).toEqual([['To Bob'], 0]));
    expect(host.sent).toHaveLength(turns + 1);
    expect(pendingJobs().map(({ id }) => id)).toEqual([first.id]);
  });

  it.each(['typed', 'pressed'])('sends one of two messages, the first one %s', async (how) => {
    const { first, second } = await bothWait();
    await host.say('yes');
    if (how === 'pressed') await pressYes(first);
    else expect((await host.use('answer', { id: first.id, reply: 'yes' })).isError).toBeFalsy();
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    const refusal = await host.use('answer', { id: second.id, reply: 'yes' });
    expect(refusal.isError).toBe(true);
    expect(sent).toHaveLength(1);
    await host.say('yes');
    expect((await host.use('answer', { id: second.id, reply: 'yes' })).isError).toBeFalsy();
    await vi.waitFor(() => expect(sent).toHaveLength(2));
  });

  const skips = ({ id }: store.BotJobRow) => caller.decide({ id, say: 'no' });

  it.each([
    ['is read before the first is skipped', ['read', 'skip']],
    ['waits in the queue while the first is skipped', ['queue', 'skip', 'read']],
  ])('for the first of two messages does not send the second when it %s', async (_, steps) => {
    const { subChatId, first, second } = await bothWait();
    const { queues, reads } = typingIn(subChatId);
    for (const step of steps) {
      if (step === 'queue') queues('yes', 'q1');
      else if (step === 'read') await reads('yes', 'q1');
      else await skips(first);
    }
    expect(pendingJobs().map(({ id }) => id)).toEqual([second.id]);
    expect((await host.use('answer', { id: second.id, reply: 'yes' })).isError).toBe(true);
    expect(sent).toEqual([]);
    await reads('yes', 'q2');
    expect((await host.use('answer', { id: second.id, reply: 'yes' })).isError).toBeFalsy();
    await vi.waitFor(() => expect(sent).toEqual(['To Bob']));
  });

  it('that waits behind other words for the first does not send the second', async () => {
    const { subChatId, first, second } = await bothWait();
    const { queues, reads } = typingIn(subChatId);
    queues('Make it Monday', 'q1');
    queues('ok, thanks', 'q2');
    pass(60_000);
    await reads('Make it Monday', 'q1');
    const changed = await host.use('answer', { id: first.id, reply: 'Make it Monday' });
    expect(changed.isError).toBeFalsy();
    await vi.waitFor(() => expect([pendingJobs().length, host.turns.size]).toEqual([2, 0]));
    expect(pendingJobs()[0].id).toBe(second.id);
    await reads('ok, thanks', 'q2');
    expect((await host.use('answer', { id: second.id, reply: 'ok, thanks' })).isError).toBe(true);
    expect(sent).toEqual([]);
  });

  it.each(['a change it may make', 'a line of its memory'])(
    'to %s, which the bot asked about itself, lets no message go',
    async (what) => {
      await caller.home();
      if (what === 'a line of its memory')
        await caller.setMemory({ memory: 'Never use Bazaar.', shown: '' });
      const change = async () => {
        if (what === 'a line of its memory')
          return !(await host.use('forget', { text: 'Bazaar' })).isError;
        try {
          const card = { title: 'Look again', words: 'By itself.', done: 'OK.', ask: 'May I?' };
          await asCall(async () => (await needsYes('own_looks', card), ''));
          return true;
        } catch {
          return false;
        }
      };
      host.agent = async (turn) => {
        if (await press(turn, letter('Friday?'))) return finishes(turn);
        await asksForIt(turn);
      };
      starts();
      const { id } = await question(1);
      expect(await change()).toBe(false);
      await host.say('Shall I forget "Never use Bazaar."?', 'assistant');
      await host.say('yes');
      expect(await change()).toBe(true);
      expect((await host.use('answer', { id, reply: 'yes' })).isError).toBe(true);
      expect(sent).toEqual([]);
    },
  );

  it('for a message that is then skipped starts no job of an app behind it', async () => {
    const { subChatId } = await caller.home();
    const { reads } = typingIn(subChatId);
    host.addApp('ask');
    host.agent = async (turn) => {
      if (turn.text.includes('blue phone')) return finishes(turn);
      await press(turn, letter('Friday?'));
      await asksForIt(turn);
    };
    starts();
    const message = await question(1);
    await asksApp();
    await reads('yes', 'm1');
    await skips(message);
    const [work] = pendingJobs();
    expect((await host.use('answer', { id: work.id, reply: 'yes' })).isError).toBe(true);
    expect(pendingJobs()).toHaveLength(1);
    await reads('yes', 'm2');
    expect((await host.use('answer', { id: work.id, reply: 'yes' })).isError).toBeFalsy();
  });

  it('for the job of an app that is then skipped does not start the next one', async () => {
    const { subChatId } = await caller.home();
    const { reads } = typingIn(subChatId);
    host.addApp('ask');
    host.agent = finishes;
    starts();
    await asksApp();
    await asksApp('phone-2', 'Post the red phone');
    const [first, next] = pendingJobs();
    await reads('yes', 'm1');
    await skips(first);
    expect((await host.use('answer', { id: next.id, reply: 'yes' })).isError).toBe(true);
    await reads('yes', 'm2');
    expect((await host.use('answer', { id: next.id, reply: 'yes' })).isError).toBeFalsy();
  });

  it.each(['the job of an app', 'the message of a task'])('is for %s alone', async (first) => {
    await caller.home();
    host.addApp('ask');
    const isAppFirst = first === 'the job of an app';
    host.agent = async (turn) => {
      if (turn.text.includes('blue phone') || (await press(turn, letter('Friday?'))))
        return finishes(turn);
      await asksForIt(turn);
    };
    if (isAppFirst) await asksApp();
    starts();
    await vi.waitFor(() =>
      expect([pendingJobs().at(-1)?.ask, host.turns.size]).toEqual(['question', 0]),
    );
    if (!isAppFirst) await asksApp();
    const [one, other] = pendingJobs();
    await host.say('yes');
    expect((await host.use('answer', { id: one.id, reply: 'yes' })).isError).toBeFalsy();
    expect((await host.use('answer', { id: other.id, reply: 'yes' })).isError).toBe(true);
    await host.say('yes');
    expect((await host.use('answer', { id: other.id, reply: 'yes' })).isError).toBeFalsy();
  });
});

describe('what a task asks', () => {
  const WORDS = { words: 'Friday?', to: 'Ana' };

  it('says whether it is about the message that was stopped', async () => {
    const said: unknown[] = [];
    host.agent = async (turn) => {
      await press(turn, letter('Friday?'));
      said.push((await asks(turn, 'May I?')).content);
      await asksForIt(turn);
    };
    starts();
    expect((await question(1)).preview).toContain('Friday?');
    expect(said).toEqual([[{ type: 'text', text: expect.stringContaining('sendsHeld') }]]);
  });

  it('is asked once, with the words as they stand on the page', async () => {
    host.agent = async (turn) => {
      if (host.sent.length === 1) {
        const { isError } = await asks(turn, 'May I answer Ana?', WORDS);
        expect(isError).toBe(true);
      }
      if (await press(turn, letter('Friday?'))) return finishes(turn);
      await asksForIt(turn);
    };
    starts();
    const job = await question(1);
    expect(job.preview).toContain('Site: ');
    await pressYes(job);
    await over();
    expect([host.sent.length, sent]).toEqual([2, ['Friday?']]);
  });

  it('is asked once too when it wants to send other words than it first wrote', async () => {
    host.agent = async (turn) => {
      if (host.sent.length === 1) {
        await press(turn, letter('Friday?'));
        const other = await asks(turn, 'Monday then?', {
          words: 'Monday?',
          to: 'Ana',
          sendsHeld: false,
        });
        expect(other.isError).toBe(true);
      }
      if (await press(turn, letter('Monday?'))) return finishes(turn);
      await asksForIt(turn);
    };
    starts();
    const job = await question(1);
    expect(job.preview).toContain('Monday?');
    await pressYes(job);
    await over();
    expect([host.sent.length, sent]).toEqual([2, ['Monday?']]);
  });

  it('may be about words that are not to be sent', async () => {
    host.agent = async (turn) => {
      await asks(turn, 'Are these words good?', WORDS);
      await asks(turn, 'Are these words good?', WORDS);
    };
    starts();
    expect((await question(1)).preview).toBe('To: Ana\n\nFriday?');
  });

  it('comes before the words go to an app, which sends without being stopped', async () => {
    host.addApp('auto');
    host.agent = async (turn) => void (await asks(turn, 'May I answer Ana?', WORDS));
    starts({ appIds: ['stockroom'] });
    expect((await question(1)).preview).toBe('To: Ana\n\nFriday?');
  });

  it.each([
    [false, 2],
    [true, 1],
  ])('holds up its next run only with messages shown first: %s', async (isOn, runs) => {
    saveAsksToSend(host.db, isOn);
    host.agent = async (turn) => {
      await asks(turn, 'May I answer Ana?', WORDS);
      await asks(turn, 'May I answer Ana?', WORDS);
    };
    starts();
    await question(1);
    pass(DAY_MS);
    checkRoutines();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(host.sent).toHaveLength(runs);
    expect(comingUp()[0].whenSays === undefined).toBe(!isOn);
  });
});
