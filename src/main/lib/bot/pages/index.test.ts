import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getBrowserRegistry } from '../../browser';
import { botPages } from '../../db/schema/bot-pages';
import { startBot, stopBot } from '..';
import { botHost } from '../host';
import { requestJob } from '../requests';
import { BOT_TIMING, giveAnswer } from '../runner';
import { resetBotScopesForTests } from '../scope';
import { getJob, insertJob } from '../store';
import { type AgentTurn, finishes, SHOP, TestHost } from '../test-host';
import { dropOldPages, readTrails } from '.';

const realOnPages = botHost.onPages;
let host: TestHost;
const timing = { ...BOT_TIMING };
beforeEach(async () => {
  host = new TestHost();
  Object.assign(BOT_TIMING, { pollMs: 1 });
  host.addApp();
  await startBot();
});
afterEach(async () => {
  await stopBot();
  Object.assign(BOT_TIMING, timing);
  resetBotScopesForTests();
});

const ask = (key: string) =>
  requestJob('stockroom', {
    key,
    title: 'Answer the sellers',
    instructions: 'Read the inbox.',
    sites: [SHOP],
    files: [],
    tools: [],
  });
const over = (id: string, state: string) =>
  vi.waitFor(() => expect(getJob(host.db, id)?.state).toBe(state));

/** Opens each address in one tab, and stays there for a second. */
function visit({ chatId }: AgentTurn, ...urls: string[]): void {
  for (const url of urls) {
    host.browse(chatId, url);
    host.now += 1000;
  }
}

it('notes each page a job got to and how long it stayed, without what follows the path', async () => {
  host.agent = (turn) => {
    visit(turn, 'about:blank', `${SHOP}/inbox?token=secret#top`, `${SHOP}/people/7`);
    // The page changed its own query, which is no other page
    visit(turn, `${SHOP}/people/7?tab=2`, `${SHOP}/inbox`);
    return finishes(turn);
  };
  const { id } = await ask('one');
  await over(id, 'done');
  expect(readTrails()).toMatchObject([
    {
      id,
      title: 'Answer the sellers',
      app: 'Stockroom',
      pages: [
        { url: `${SHOP}/inbox`, ms: 1000 },
        { url: `${SHOP}/people/7`, ms: 2000 },
        { url: `${SHOP}/inbox`, ms: 1000 },
      ],
    },
  ]);
});

it('carries on after an answer without counting the page that was open already', async () => {
  let turn = 0;
  host.agent = (now) => {
    turn += 1;
    if (turn === 1) {
      visit(now, `${SHOP}/inbox`);
      return now.call('bot_ask', { kind: 'question', question: 'Which one?' });
    }
    host.browse(now.chatId, `${SHOP}/inbox`);
    visit(now, `${SHOP}/item/1`);
    return finishes(now);
  };
  const { id } = await ask('one');
  await over(id, 'needs_you');
  host.now += 60_000;
  giveAnswer(id, { text: 'The blue one', isYes: false });
  await over(id, 'done');
  expect(readTrails()[0].pages).toEqual([
    { url: `${SHOP}/inbox`, ms: 1000 },
    { url: `${SHOP}/item/1`, ms: 1000 },
  ]);
});

it('stops counting a page once its tab closed or went blank, and counts coming back to it', async () => {
  host.agent = (turn) => {
    visit(turn, `${SHOP}/a`, 'about:blank', `${SHOP}/a`);
    host.browse(turn.chatId, `${SHOP}/a`, `${SHOP}/b`);
    host.now += 1000;
    host.browse(turn.chatId, `${SHOP}/a`);
    host.now += 5000;
    return finishes(turn);
  };
  const { id } = await ask('one');
  await over(id, 'done');
  expect(readTrails()[0].pages).toEqual([
    { url: `${SHOP}/a`, ms: 1000 },
    { url: `${SHOP}/a`, ms: 1000 },
    { url: `${SHOP}/b`, ms: 1000 },
  ]);
});

it('forgets pages after a month, and jobs that opened none are not listed', () => {
  const job = {
    sourceKind: 'routine' as const,
    sourceId: 'news',
    sourceName: 'News',
    title: 'Read the news',
    instructions: '',
    data: null,
    apps: [],
    sites: [SHOP],
    files: [],
    state: 'done' as const,
    createdAt: 1,
  };
  const { id: jobId } = insertJob(host.db, { ...job, key: 'read' });
  insertJob(host.db, { ...job, key: 'no pages' });
  const day = 86_400_000;
  const old = { jobId, url: `${SHOP}/old`, openedAt: host.now - 31 * day };
  const recent = { jobId, url: `${SHOP}/new`, openedAt: host.now - day };
  host.db.insert(botPages).values([old, recent]).run();
  dropOldPages();
  expect(readTrails()).toEqual([
    {
      id: jobId,
      title: 'Read the news',
      app: null,
      at: recent.openedAt,
      pages: [{ url: `${SHOP}/new`, ms: null }],
    },
  ]);
});

it("follows the chat's own browser", () => {
  const told = vi.fn();
  const onState = vi.spyOn(getBrowserRegistry(), 'onState').mockImplementation((chatId, tell) => {
    tell({ chatId, pages: [], activePageId: null, emulation: {} });
    return () => undefined;
  });
  realOnPages('chat-1', told);
  expect(onState.mock.calls[0][0]).toBe('chat-1');
  expect(told).toHaveBeenCalledExactlyOnceWith([]);
});
