import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import * as database from '../../../db';
import { chats, subChatMessages, subChats } from '../../../db/schema';
import { freshDb } from '../../../db/test-utils/fresh-db';

const REACHED = /^Claude usage limit reached\. Carries on by itself /;

/** Loaded after the spy, because the limit waits take the database handle as they load. */
async function setup() {
  const db = freshDb();
  vi.spyOn(database, 'getDatabase').mockReturnValue(db);
  db.insert(chats).values({ id: 'c', name: 'Payments', provider: 'claude-code' }).run();
  db.insert(subChats).values({ id: 's', chatId: 'c' }).run();
  for (const [seq, role] of ['user', 'assistant'].entries()) {
    const message = JSON.stringify({ id: `m${seq}`, role, parts: [{ type: 'text', text: 'Hi' }] });
    db.insert(subChatMessages).values({ subChatId: 's', seq, message }).run();
  }
  const { liveChats, liveNews } = await import('./sources');
  const { settleLimitWait } = await import('../../../limit-waits');
  return { liveChats, liveNews, settleLimitWait };
}

let app: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => {
  app = await setup();
}, 60_000);
afterAll(() => {
  vi.restoreAllMocks();
});

it('knows what a stopped chat waits for, also while its limit is still being recorded', async () => {
  const { liveChats, liveNews, settleLimitWait } = app;
  expect(await liveNews.waitOf('s')).toBeNull();
  let reset = (_at: number) => {};
  const plan = { account: null, reset: () => new Promise<number>((done) => (reset = done)) };
  const limit = { resetsAt: null };
  const recorded = settleLimitWait({ subChatId: 's', messageId: 'm1', limit, plan });
  const line = liveNews.waitOf('s');
  reset(Date.now() + 3_600_000);
  expect(await line).toMatch(REACHED);
  await recorded;
  expect(liveChats.waits().get('s')).toMatch(REACHED);
});

it('does not take what Frink wrote to wake a chat for the person’s words', () => {
  const parts = [{ type: 'text', text: 'Your sub-agent has finished.' }];
  const wake = { id: 'wake', role: 'user', parts, metadata: { source: 'sub-agent' } };
  const message = JSON.stringify(wake);
  database.getDatabase().insert(subChatMessages).values({ subChatId: 's', seq: 2, message }).run();
  expect(app.liveChats.read('s')).toEqual({ person: 'Hi', reply: 'Hi' });
});
