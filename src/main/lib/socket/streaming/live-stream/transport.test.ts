import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as analytics from '../../../analytics';
import * as database from '../../../db';
import { __resetSubChatLocks } from '../../../db/repos/sub-chat-mutex';
import { createSubChat, getSubChatById, updateSubChatMessages } from '../../../db/repos/sub-chats';
import * as transcripts from '../../../db/repos/sub-chat-messages';
import * as schema from '../../../db/schema';
import { freshDb, type TestDb } from '../../../db/test-utils/fresh-db';
import * as sentry from '../../../sentry';
import {
  _clearLiveStreamRegistryForTests,
  getLiveStreamSeed,
  recordLiveStreamStart,
} from './index';
import { subscribeTurnFinalized } from './completion-events';
import { createLiveStreamTransport } from './transport';

// Real repo + registry + transport over an in-memory DB: the terminal write and what the renderer
// is handed afterwards are asserted together.
let db: TestDb;

const finalParts = [{ type: 'text', text: 'the turn that was rolled away' }];

async function startTurn(): Promise<string> {
  await db.insert(schema.chats).values({ id: 'chat-1' });
  const row = await createSubChat(db, {
    chatId: 'chat-1',
    messages: JSON.stringify([
      { id: 'u1', role: 'user', parts: [] },
      { id: 'a1', role: 'assistant', parts: [] },
      { id: 'u2', role: 'user', parts: [] },
    ]),
  });
  recordLiveStreamStart({
    chatId: 'chat-1',
    subChatId: row.id,
    assistantMessageId: 'a2',
    streamEpoch: 'epoch-1',
  });
  return row.id;
}

async function completeTurn(subChatId: string) {
  const broadcast = vi.fn();
  await createLiveStreamTransport({ broadcast }).sendExecuteCompleteDirect({
    chatId: 'chat-1',
    subChatId,
    assistantMessageId: 'a2',
    streamEpoch: 'epoch-1',
    finalParts,
  });
  const settled = broadcast.mock.calls.find(([channel]) => channel === 'socket:stream-settled');
  const stored = (await getSubChatById(db, subChatId))?.messages ?? [];
  return {
    storedIds: stored.map((message) => message.id),
    settled: settled?.[1],
    terminal: getLiveStreamSeed(subChatId).terminals[0],
  };
}

describe('a turn completing through the live-stream transport', () => {
  beforeEach(() => {
    db = freshDb();
    vi.spyOn(database, 'getDatabase').mockImplementation(() => db);
    __resetSubChatLocks();
    _clearLiveStreamRegistryForTests();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('commits its message and reports the terminal as durable', async () => {
    const subChatId = await startTurn();

    const { storedIds, settled } = await completeTurn(subChatId);

    expect(storedIds).toEqual(['u1', 'a1', 'u2', 'a2']);
    expect(settled?.terminalDurability).toEqual({ durability: 'committed' });
  });

  it('neither writes a rolled-away turn back nor hands the renderer its parts', async () => {
    const subChatId = await startTurn();
    await updateSubChatMessages(db, subChatId, (messages) => messages.slice(0, 2));

    const { storedIds, settled, terminal } = await completeTurn(subChatId);

    expect(storedIds).toEqual(['u1', 'a1']);
    expect(settled?.terminalDurability).toEqual({ durability: 'non-durable' });
    expect(settled).not.toHaveProperty('parts');
    expect(terminal).toMatchObject({ durability: 'non-durable' });
    expect(terminal?.parts).toBeUndefined();
  });

  it('notes when a turn ended that failed before it wrote a word', async () => {
    const subChatId = await startTurn();
    db.update(schema.subChats)
      .set({ updatedAt: new Date(0) })
      .run();
    await createLiveStreamTransport({ broadcast: vi.fn() }).sendErrorDirect({
      chatId: 'chat-1',
      subChatId,
      assistantMessageId: 'a2',
      streamEpoch: 'epoch-1',
      error: 'You are signed out.',
    });
    const row = await getSubChatById(db, subChatId);
    expect(row?.updatedAt?.getTime()).toBeGreaterThan(0);
  });

  it('still tells the app a turn failed, and reports it, when its end could not be saved', async () => {
    const report = vi.spyOn(sentry, 'captureContained').mockImplementation(() => {});
    const locked = new Error('database is locked');
    vi.spyOn(transcripts, 'touchSubChat').mockImplementation(() => {
      throw locked;
    });
    const subChatId = await startTurn();
    const broadcast = vi.fn();
    const failure = { chatId: 'chat-1', subChatId, assistantMessageId: 'a2', error: 'Signed out.' };

    await createLiveStreamTransport({ broadcast }).sendErrorDirect(failure);

    expect(report).toHaveBeenCalledWith(locked, { surface: 'live-stream-unsaved-end' });
    expect(broadcast).toHaveBeenCalledWith('socket:error', expect.objectContaining(failure));
  });

  it("records the PR link from a contentless turn's checkpointed parts, and hands them on", async () => {
    // finalize keeps the checkpoint and the transport reads the PR from what finalize returns, so
    // a wrong returned message would drop the link even though the row is right.
    vi.spyOn(analytics, 'trackPRCreated').mockImplementation(() => {});
    const prUrl = 'https://github.com/acme/app/pull/42';
    const checkpointed = [{ type: 'text', text: `Opened ${prUrl}` }];
    await db.insert(schema.chats).values({ id: 'chat-1' });
    const row = await createSubChat(db, {
      chatId: 'chat-1',
      messages: JSON.stringify([
        { id: 'u1', role: 'user', parts: [] },
        { id: 'a2', role: 'assistant', parts: checkpointed },
      ]),
    });
    recordLiveStreamStart({
      chatId: 'chat-1',
      subChatId: row.id,
      assistantMessageId: 'a2',
      streamEpoch: 'epoch-1',
    });

    const finalized = vi.fn();
    const stop = subscribeTurnFinalized(finalized);
    await createLiveStreamTransport({ broadcast: vi.fn() }).sendExecuteCompleteDirect({
      chatId: 'chat-1',
      subChatId: row.id,
      assistantMessageId: 'a2',
      streamEpoch: 'epoch-1',
      finalParts: [{ type: 'step-start' }],
    });

    stop();
    expect(finalized).toHaveBeenCalledExactlyOnceWith({ chatId: 'chat-1', parts: checkpointed });
    const chat = db.select().from(schema.chats).where(eq(schema.chats.id, 'chat-1')).get();
    expect(chat?.prUrl).toBe(prUrl);
    expect((await getSubChatById(db, row.id))?.messages[1]?.parts).toEqual(checkpointed);
  });
});
