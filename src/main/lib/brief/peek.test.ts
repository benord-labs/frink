import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as traySources from '../../windows/tray/sources';
import * as database from '../db';
import * as flowRuns from '../db/repos/flow-runs';
import { chats, claudeCodeCredentials, subChatMessages, subChats } from '../db/schema';
import { freshDb, type TestDb } from '../db/test-utils/fresh-db';
import * as limitWaits from '../limit-waits';
import * as mobileChat from '../mobile/domain/chat';
import { peekTabs } from './peek';
import { storeRows } from './store';

let db: TestDb;

function seed(id: string, text: string, chat: Partial<typeof chats.$inferInsert> = {}) {
  db.insert(chats)
    .values({ id, name: `Chat ${id}`, accountId: 'login', ...chat })
    .run();
  db.insert(subChats)
    .values({ id: `${id}-1`, chatId: id, updatedAt: new Date() })
    .run();
  const message = JSON.stringify({
    id: `${id}-m`,
    role: 'assistant',
    parts: [{ type: 'text', text }],
  });
  db.insert(subChatMessages)
    .values({ subChatId: `${id}-1`, seq: 0, message })
    .run();
}

beforeEach(() => {
  db = freshDb();
  vi.spyOn(database, 'getDatabase').mockReturnValue(db);
  vi.spyOn(limitWaits, 'listLimitWaits').mockReturnValue([]);
  db.insert(claudeCodeCredentials).values({ id: 'login', type: 'claude-code' }).run();
});

afterEach(() => vi.restoreAllMocks());

it('gives a waiting chat its question, and opens it at the message that asks', async () => {
  seed('a', 'Should I merge it?');
  const { peeks, rows } = await peekTabs(['a-1']);
  expect(peeks).toMatchObject([
    {
      id: 'a-1',
      chat: 'Chat a',
      state: 'needs_you',
      target: { chatId: 'a', subChatId: 'a-1', messageId: 'a-m' },
      row: { key: 'ask:a-1', title: 'Should I merge it?' },
    },
  ]);
  expect(rows.map(({ row }) => row.key)).toEqual(['ask:a-1']);
});

it('leads to its own tab when only the chat is known to wait', async () => {
  seed('a', 'Stopped to ask for a few things.');
  vi.spyOn(traySources, 'readTraySaved').mockResolvedValue({
    names: new Map([['a', 'Chat a']]),
    waits: [{ key: 'a', kind: 'attention' }],
    approvals: [],
  });
  const { peeks } = await peekTabs(['a-1']);
  expect(peeks).toMatchObject([
    { state: 'needs_you', row: { key: 'wait:a:a-1', kind: 'review', subChatId: 'a-1' } },
  ]);
});

it('lists what each of two tabs of one chat asks permission for', async () => {
  seed('a', 'On it.');
  db.insert(subChats).values({ id: 'a-2', chatId: 'a', updatedAt: new Date() }).run();
  const asks = (subChatId: string) => ({ chatId: 'a', subChatId, requestId: `ask-${subChatId}` });
  vi.spyOn(traySources, 'readTrayLive').mockReturnValue({
    permissions: [asks('a-1'), asks('a-2')],
    questions: [],
    working: [],
    canApprove: false,
  });
  const { peeks } = await peekTabs(['a-1', 'a-2']);
  expect(peeks.map(({ row }) => [row?.key, row?.subChatId])).toEqual([
    ['permission:ask-a-1', 'a-1'],
    ['permission:ask-a-2', 'a-2'],
  ]);
});

it('opens a chat that asks while a Flow runs it, as the Flow takes no answer from outside', async () => {
  seed('a', 'Should I merge it?');
  vi.spyOn(flowRuns, 'getActiveFlowRunForSubChat').mockResolvedValue({ id: 'run' });
  const { peeks, rows } = await peekTabs(['a-1']);
  expect(peeks).toMatchObject([
    { state: 'needs_you', row: { kind: 'review', title: 'Should I merge it?', options: [] } },
  ]);
  expect(rows).toMatchObject([{ action: { kind: 'open' } }]);
});

it('does not call a chat done that stopped before it answered', async () => {
  seed('a', 'All done.');
  const message = JSON.stringify({
    id: 'mine',
    role: 'user',
    parts: [{ type: 'text', text: 'And the other one?' }],
  });
  db.insert(subChatMessages).values({ subChatId: 'a-1', seq: 1, message }).run();
  expect((await peekTabs(['a-1'])).peeks).toMatchObject([{ state: 'stopped', says: null }]);
});

it('tells a finished chat from one still at work', async () => {
  seed('a', 'All done.');
  seed('b', 'On it.');
  vi.spyOn(mobileChat, 'subChatActivity').mockImplementation((id) =>
    id === 'b-1' ? 'running' : 'idle',
  );
  const { peeks } = await peekTabs(['a-1', 'b-1']);
  expect(peeks.map(({ id, state, row }) => [id, state, row])).toEqual([
    ['a-1', 'done', null],
    ['b-1', 'working', null],
  ]);
});

it('leaves out a chat that is archived, was never there or is the bot’s own', async () => {
  seed('a', 'Should I merge it?', { archivedAt: new Date() });
  expect(await peekTabs(['a-1', 'nope'])).toEqual({ peeks: [], rows: [] });
});

it('still says that a chat put aside in the brief needs the person, without asking again', async () => {
  seed('a', 'Should I merge it?');
  const [asking] = (await peekTabs(['a-1'])).rows;
  storeRows([{ subChatId: 'a-1', textHash: asking.row.reply?.textHash ?? '', dismissed: true }]);
  const { peeks, rows } = await peekTabs(['a-1']);
  expect(peeks).toMatchObject([{ state: 'needs_you', row: null }]);
  expect(rows).toEqual([]);
});

it('says that Frink takes up a chat again once its usage limit is over', async () => {
  seed('a', 'You have hit your limit.');
  vi.spyOn(limitWaits, 'listLimitWaits').mockReturnValue([
    {
      chatId: 'a',
      subChatId: 'a-1',
      provider: 'claude-code',
      state: 'waiting',
      kind: 'continue',
      restart: null,
      resetsAt: Date.now() + 60_000,
      resumeAt: Date.now() + 60_000,
      keepsAwake: false,
    },
  ]);
  expect((await peekTabs(['a-1'])).peeks).toMatchObject([{ state: 'paused', row: null }]);
});
