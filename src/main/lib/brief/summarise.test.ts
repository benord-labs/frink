import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as oneShot from '../claude/one-shot';
import * as credentials from '../credentials';
import * as database from '../db';
import { chats, subChats } from '../db/schema';
import { freshDb } from '../db/test-utils/fresh-db';
import type { GatheredRow } from './gather';
import { readStoredRows, savePlainWords } from './store';
import { askForLines, createLineWriter } from './summarise';

const entry = (id: string, accountId = 'login'): GatheredRow => ({
  row: {
    key: `ask:${id}`,
    kind: 'ask',
    chatId: 'c',
    subChatId: id,
    chat: 'Chat',
    project: null,
    title: 'Rule text',
    why: null,
    options: [],
    since: 0,
    reply: { messageId: 'm', textHash: `hash-${id}` },
    target: { chatId: 'c' },
  },
  action: { kind: 'send' },
  taskId: null,
  unwritten: { accountId, text: 'Want me to merge it?' },
});

beforeEach(() => {
  const db = freshDb();
  vi.spyOn(database, 'getDatabase').mockReturnValue(db);
  db.insert(chats).values({ id: 'c' }).run();
  for (const id of ['s1', 's2', 's3']) db.insert(subChats).values({ id, chatId: 'c' }).run();
});
afterEach(() => vi.restoreAllMocks());

describe('askForLines', () => {
  const answerWith = (answer: Awaited<ReturnType<typeof oneShot.askClaudeOnce>>) => {
    vi.spyOn(credentials, 'getClaudeCodeTokenById').mockResolvedValue({
      token: 'token',
      label: null,
      isApiKey: false,
      type: 'claude-code',
    });
    return vi.spyOn(oneShot, 'askClaudeOnce').mockResolvedValue(answer);
  };

  it('keeps the lines of rows it asked about, one line each and at most three answers', async () => {
    const lines = [
      { id: 0, title: 'Merge\n it?', why: '', options: ['Yes', 'Yes', '', 'No', 'Later', 'Never'] },
      { id: 1, title: '', why: 'No title came back', options: [] },
      { id: 9, title: 'Not a row', why: '', options: [] },
    ];
    const ask = answerWith({ text: '', structured: { lines } });
    await askForLines('login', [entry('s1'), entry('s2')]);

    expect(ask).toHaveBeenCalledOnce();
    expect(readStoredRows()).toEqual({
      s1: {
        textHash: 'hash-s1',
        line: { title: 'Merge it?', why: null, options: ['Yes', 'No', 'Later'] },
      },
    });
  });

  it.each([null, { text: "You've hit your limit" }])(
    'keeps nothing when it fails',
    async (answer) => {
      answerWith(answer);
      await askForLines('login', [entry('s1')]);
      expect(readStoredRows()).toEqual({});
    },
  );
});

describe('createLineWriter', () => {
  it('makes one call per login and does not repeat a failed one straight away', async () => {
    const changed = vi.fn();
    const write = vi.fn().mockResolvedValue(undefined);
    const writer = createLineWriter(changed, write);
    const rows = [entry('s1'), entry('s2', 'other'), entry('s3')];

    writer.start(rows);
    writer.start(rows);
    expect(writer.isWriting()).toBe(true);
    expect(write.mock.calls).toEqual([
      ['login', [rows[0], rows[2]]],
      ['other', [rows[1]]],
    ]);
    await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(2));
    expect(writer.isWriting()).toBe(false);
    writer.start(rows);
    expect(write).toHaveBeenCalledTimes(2);
  });

  it('writes nothing with plain words turned off', () => {
    const write = vi.fn();
    savePlainWords(false);
    createLineWriter(vi.fn(), write).start([entry('s1')]);
    expect(write).not.toHaveBeenCalled();
  });
});
