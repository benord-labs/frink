import { and, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../../schema';
import { freshDb, type TestDb } from '../../test-utils/fresh-db';
import { createSubChat, getSubChatById } from '../sub-chats';
import {
  copyTranscript,
  latestAnsweredDispatchTaskId,
  latestAnsweredDispatchTaskIds,
  latestDispatchTaskIds,
  newestReplies,
  proseFrom,
  readTranscriptMessage,
  readTranscripts,
  readTranscriptTail,
  transcriptHasMessage,
  transcriptUnchanged,
} from './index';

let db: TestDb;
const transcript = [{ id: 'm1', role: 'user', parts: [{ type: 'text', text: 'hi' }] }];

beforeEach(async () => {
  db = freshDb();
  await db.insert(schema.chats).values({ id: 'chat-1' });
  await createSubChat(db, { id: 'sub-1', chatId: 'chat-1', messages: JSON.stringify(transcript) });
  await createSubChat(db, { id: 'sub-2', chatId: 'chat-1' });
  await db
    .insert(schema.subChatMessages)
    .values({ subChatId: 'sub-2', seq: 0, message: '{corrupt' });
});

describe('sub-chat transcript access', () => {
  it('reads transcripts by id and skips a corrupt message', () => {
    const read = readTranscripts(db, ['sub-1', 'sub-2', 'missing']);
    expect(read.get('sub-1')).toEqual(transcript);
    expect(read.get('sub-2')).toEqual([]);
    expect(read.has('missing')).toBe(false);
  });

  it('reads the last prose of each newest message, past the tools after it', async () => {
    const parts = [
      { type: 'text', text: 'First' },
      ...Array.from({ length: 10 }, () => ({ type: 'tool-Bash' })),
      { type: 'text', text: 'Last' },
      { type: 'text', text: '  ' },
      { type: 'tool-Bash' },
    ];
    const message = JSON.stringify({ id: 'm2', role: 'assistant', parts });
    await db.insert(schema.subChatMessages).values({ subChatId: 'sub-1', seq: 1, message });

    const replies = newestReplies(db, ['sub-1', 'sub-2', 'missing']);
    const newest = {
      messageId: 'm2',
      role: 'assistant',
      text: 'Last',
      seq: 1,
      chars: 11,
      failed: false,
    };
    expect([...replies]).toEqual([['sub-1', newest]]);
  });

  it('reads the prose of the newest messages from a point, and which turns were cut off', async () => {
    const said = (seq: number, text: string, metadata = {}) => ({
      subChatId: 'sub-1',
      seq,
      message: JSON.stringify({
        id: `r${seq}`,
        role: 'assistant',
        parts: [{ type: 'text', text }, { type: 'tool-Bash' }, { type: 'text', text: '🚀' }],
        metadata,
      }),
    });
    await db
      .insert(schema.subChatMessages)
      .values([
        said(1, 'One'),
        said(2, 'Two', { resultSubtype: 'error_during_execution' }),
        { subChatId: 'sub-1', seq: 3, message: '{corrupt' },
        said(4, 'Four', { resultSubtype: 'success' }),
      ]);

    const reply = { role: 'assistant', messageId: 'r4', seq: 4, chars: 5, failed: false };
    expect(proseFrom(db, 'sub-1', 1, 2)).toEqual([
      { ...reply, messageId: 'r2', seq: 2, chars: 4, texts: ['Two', '🚀'], failed: true },
      { ...reply, texts: ['Four', '🚀'] },
    ]);
    expect(proseFrom(db, 'sub-1', 5)).toEqual([]);
  });

  it('answers whether a message exists, and null for a missing sub-chat', () => {
    expect(transcriptHasMessage(db, 'sub-1', 'm1')).toBe(true);
    expect(transcriptHasMessage(db, 'sub-1', 'other')).toBe(false);
    expect(transcriptHasMessage(db, 'sub-1', undefined)).toBe(true);
    expect(transcriptHasMessage(db, 'missing', undefined)).toBeNull();
  });

  it('matches a message id in a transcript that holds a corrupt row', async () => {
    await db
      .insert(schema.subChatMessages)
      .values({ subChatId: 'sub-2', seq: 1, message: '{"id":"m2"}' });
    expect(transcriptHasMessage(db, 'sub-2', 'm2')).toBe(true);
    expect(transcriptHasMessage(db, 'sub-2', 'other')).toBe(false);
    expect(transcriptHasMessage(db, 'missing', 'm2')).toBeNull();
  });

  it('reads one message by its id, in its own sub-chat only', async () => {
    await db
      .insert(schema.subChatMessages)
      .values({ subChatId: 'sub-2', seq: 1, message: '{"id":"m2"}' });
    expect(readTranscriptMessage(db, 'sub-1', 'm1')).toEqual(transcript[0]);
    expect(readTranscriptMessage(db, 'sub-2', 'm2')).toEqual({ id: 'm2' });
    expect(readTranscriptMessage(db, 'sub-2', 'm1')).toBeNull();
  });

  it('matches only string message ids', async () => {
    await db.insert(schema.subChatMessages).values([
      { subChatId: 'sub-2', seq: 1, message: '{"id":{"a":1}}' },
      { subChatId: 'sub-2', seq: 2, message: '{"id":5}' },
    ]);
    expect(transcriptHasMessage(db, 'sub-2', '{"a":1}')).toBe(false);
    expect(transcriptHasMessage(db, 'sub-2', '5')).toBe(false);
  });

  it('reads the newest messages oldest first, or null when a row it reads is corrupt', async () => {
    const rows = ['m1', 'm2', 'm3', 'm4'].map((id) => ({ id, role: 'user', parts: [] }));
    await createSubChat(db, { id: 'sub-t', chatId: 'chat-1', messages: JSON.stringify(rows) });
    expect(readTranscriptTail(db, 'sub-t', 2)).toEqual({ messages: rows.slice(2), hasMore: true });
    expect(readTranscriptTail(db, 'sub-t', 4)).toEqual({ messages: rows, hasMore: false });
    expect(readTranscriptTail(db, 'missing', 2)).toEqual({ messages: [], hasMore: false });
    await db
      .update(schema.subChatMessages)
      .set({ message: '{corrupt' })
      .where(and(eq(schema.subChatMessages.subChatId, 'sub-t'), eq(schema.subChatMessages.seq, 0)));
    expect(readTranscriptTail(db, 'sub-t', 2)).toEqual({ messages: rows.slice(2), hasMore: true });
    expect(readTranscriptTail(db, 'sub-t', 3)).toBeNull();
  });

  it('holds only while the transcript is unchanged', () => {
    const holds = (messages: unknown[]) =>
      db
        .select({ id: schema.subChats.id })
        .from(schema.subChats)
        .where(transcriptUnchanged(db, 'sub-1', messages))
        .all().length > 0;
    expect(holds(transcript)).toBe(true);
    expect(holds([...transcript, { id: 'm2', role: 'assistant', parts: [] }])).toBe(false);
  });

  it('copies a transcript onto another sub-chat', async () => {
    await createSubChat(db, { id: 'sub-3', chatId: 'chat-1' });
    copyTranscript(db, 'sub-1', 'sub-3');
    expect((await getSubChatById(db, 'sub-3'))?.messages).toEqual(transcript);
  });
});

describe('latestAnsweredDispatchTaskId', () => {
  const dispatched = (id: string, taskId: string) => ({
    id,
    role: 'user',
    parts: [{ type: 'text', text: `prompt for ${taskId}` }],
    metadata: { dispatchTaskId: taskId },
  });
  const typed = (id: string) => ({ id, role: 'user', parts: [{ type: 'text', text: 'typed' }] });
  const reply = (id: string) => ({ id, role: 'assistant', parts: [{ type: 'text', text: 'ok' }] });

  async function seed(messages: unknown[]): Promise<void> {
    await createSubChat(db, { id: 'sub-d', chatId: 'chat-1', messages: JSON.stringify(messages) });
  }

  it('returns the newest dispatched prompt the session replied to', async () => {
    await seed([dispatched('u1', 'task-a'), reply('a1'), dispatched('u2', 'task-b'), reply('a2')]);
    expect(latestAnsweredDispatchTaskId(db, 'sub-d')).toBe('task-b');
  });

  it('skips a dispatched prompt nothing replied to and returns the one before it', async () => {
    await seed([dispatched('u1', 'task-a'), reply('a1'), dispatched('u2', 'task-b')]);
    expect(latestAnsweredDispatchTaskId(db, 'sub-d')).toBe('task-a');
  });

  it("does not credit a later turn's reply to a dispatched prompt that never ran", async () => {
    await seed([
      dispatched('u1', 'task-a'),
      reply('a1'),
      dispatched('u2', 'task-b'),
      typed('u3'),
      reply('a3'),
    ]);
    expect(latestAnsweredDispatchTaskId(db, 'sub-d')).toBe('task-a');
  });

  it('ignores typed replies, which carry no dispatch identity', async () => {
    await seed([dispatched('u1', 'task-a'), reply('a1'), typed('u2'), reply('a2')]);
    expect(latestAnsweredDispatchTaskId(db, 'sub-d')).toBe('task-a');
  });

  it('is null for a transcript with no dispatched prompt, or none answered', async () => {
    expect(latestAnsweredDispatchTaskId(db, 'sub-1')).toBeNull();
    await seed([reply('a0'), dispatched('u1', 'task-a')]);
    expect(latestAnsweredDispatchTaskId(db, 'sub-d')).toBeNull();
  });

  it('resolves many sub-chats in one call, each to its own newest answered prompt', async () => {
    await seed([dispatched('u1', 'task-a'), reply('a1'), dispatched('u2', 'task-b'), reply('a2')]);
    await createSubChat(db, {
      id: 'sub-e',
      chatId: 'chat-1',
      messages: JSON.stringify([
        dispatched('u1', 'task-c'),
        reply('a1'),
        dispatched('u2', 'task-d'),
      ]),
    });
    const answered = latestAnsweredDispatchTaskIds(db, ['sub-d', 'sub-e', 'sub-1']);
    expect([...answered]).toEqual([
      ['sub-d', 'task-b'],
      ['sub-e', 'task-c'],
    ]);
  });

  it("reads each sub-chat's newest dispatched prompt, answered or not", async () => {
    await seed([dispatched('u1', 'task-a'), reply('a1'), dispatched('u2', 'task-b'), typed('u3')]);
    expect([...latestDispatchTaskIds(db, ['sub-d', 'sub-1'])]).toEqual([['sub-d', 'task-b']]);
  });
});
