import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import { setPreference } from '../../../db/repos/composer-settings';
import { getPrWatchRow, insertPrWatch, listPrWatchRows } from '../../../db/repos/pr-watches';
import * as schema from '../../../db/schema';
import { freshDb, type TestDb } from '../../../db/test-utils/fresh-db';
import { ChatBusyError, DuplicateMessageError } from '../../../socket/execution/send-admission';
import { initialWatchState } from './evaluate';
import { type BaseChecks, GhReadError, type PrRead } from './read';
import { check, prRead } from './test-fixtures';
import { AUTO_WATCH_PREFERENCE, PrWatcher, type PrWatcherDeps } from './watcher';

const URL = 'https://github.com/o/r/pull/7';
const CHAT_CREATED = new Date('2026-12-16T11:00:00Z');
const RED: PrRead['checks'] = [
  check('lint', 'failure', 'https://github.com/o/r/actions/runs/11/job/22'),
];

type SendArgs = Parameters<PrWatcherDeps['sendMessage']>;

let db: TestDb;
let now: number;
let current: PrRead;
let base: BaseChecks;
let busy: boolean;
let sent: SendArgs[0][];
let sendMessage: Mock<PrWatcherDeps['sendMessage']>;
let watcher: PrWatcher;

// Mirrors the real admission: beforeSend runs first, and a reused message id is a duplicate.
async function admit(...[payload, options]: SendArgs): Promise<void> {
  await options?.beforeSend?.();
  if (sent.some((message) => message.userMessage.id === payload.userMessage.id)) {
    throw new DuplicateMessageError();
  }
  sent.push(payload);
}

function deps(): PrWatcherDeps {
  return {
    db: () => db,
    readPullRequest: vi.fn(async () => current),
    markBotReviews: vi.fn(async (read: PrRead) => read),
    readBaseChecks: vi.fn(async () => base),
    readViewer: vi.fn(async () => 'me'),
    sendMessage,
    isBusy: vi.fn(async () => busy),
    broadcast: vi.fn(),
    now: () => now,
  };
}

function watch(overrides: Partial<Parameters<typeof insertPrWatch>[1]> = {}) {
  const row = insertPrWatch(db, {
    chatId: 'chat-1',
    subChatId: 'sub-1',
    prUrl: URL,
    status: 'watching',
    state: JSON.stringify({ ...initialWatchState(now, false), headSha: current.headSha }),
    ...overrides,
  });
  if (!row) throw new Error('watch not inserted');
  return row;
}

const row = (id: string) => getPrWatchRow(db, id);

beforeEach(async () => {
  db = freshDb();
  now = Date.parse('2026-12-16T12:00:00Z');
  current = prRead();
  base = { failing: [], pending: [] };
  busy = false;
  sent = [];
  sendMessage = vi.fn(admit);
  watcher = new PrWatcher(deps());
  await db.insert(schema.chats).values({ id: 'chat-1', projectId: null, createdAt: CHAT_CREATED });
  await db.insert(schema.subChats).values({ id: 'sub-1', chatId: 'chat-1' });
});

afterEach(() => watcher.stop());

describe('PrWatcher delivery', () => {
  it('wakes the chat once with the card in metadata, and stays quiet on the same news', async () => {
    const { id } = watch();
    current = prRead({ checks: RED });

    await watcher.sweep();
    await watcher.sweep();

    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ chatId: 'chat-1', subChatId: 'sub-1' });
    expect(sent[0].userMessage.parts[0].text).toContain(
      'gh run view 11 --job 22 --repo o/r --log-failed',
    );
    expect(sent[0].userMessage.metadata?.triggerSummary).toMatchObject({
      title: 'PR #7 · 1 check failed',
    });
    expect(JSON.parse(row(id)?.state ?? '{}')).toMatchObject({
      toldFailed: ['lint'],
      fixRounds: 1,
    });
  });

  it('holds news while the chat is busy, then delivers it once the chat is free', async () => {
    const { id } = watch();
    current = prRead({ checks: RED });
    busy = true;

    await watcher.sweep();
    expect(sent).toHaveLength(0);
    expect(JSON.parse(row(id)?.state ?? '{}').toldFailed).toEqual([]);
    expect(JSON.parse(row(id)?.snapshot ?? '{}').phase).toBe('failing');

    busy = false;
    await watcher.sweep();
    expect(sent).toHaveLength(1);
  });

  it('drops a read that a finished turn made stale, rather than reporting what it may have fixed', async () => {
    watch();
    current = prRead({ checks: RED });
    const watcherDeps = deps();
    watcherDeps.readPullRequest = vi.fn(async () => {
      now += 1;
      watcher.noteCompletion('sub-1');
      return current;
    });
    watcher = new PrWatcher(watcherDeps);

    await watcher.sweep();

    expect(sent).toHaveLength(0);
  });

  it('counts a send whose message already landed as delivered, so a retry never duplicates', async () => {
    const { id } = watch();
    current = prRead({ checks: RED });
    sendMessage.mockImplementationOnce(async (...args) => {
      await admit(...args);
      throw new Error('LOGIN_REMOVED');
    });

    await watcher.sweep();
    expect(JSON.parse(row(id)?.state ?? '{}').toldFailed).toEqual([]);

    await watcher.sweep();
    expect(sent).toHaveLength(1);
    expect(JSON.parse(row(id)?.state ?? '{}').toldFailed).toEqual(['lint']);
  });

  it('ends the watch when its chat was archived', async () => {
    const { id } = watch();
    await db
      .update(schema.chats)
      .set({ archivedAt: new Date() })
      .where(eq(schema.chats.id, 'chat-1'));
    current = prRead({ checks: RED });

    await watcher.sweep();

    expect(sent).toHaveLength(0);
    expect(row(id)?.status).toBe('ended');
    expect(row(id)?.snapshot).toContain('archived');
  });

  it('keeps watching through a failed read and says what blocked it', async () => {
    const { id } = watch();
    const watcherDeps = deps();
    watcherDeps.readPullRequest = vi.fn(async () => {
      throw new GhReadError('signed-out', 'GitHub CLI (gh) is signed out. Run gh auth login.');
    });
    watcher = new PrWatcher(watcherDeps);

    await watcher.sweep();

    expect(row(id)?.status).toBe('watching');
    expect(row(id)?.snapshot).toContain('signed out');
  });

  it('never overwrites a Stop that lands while a wake is being sent', async () => {
    const { id } = watch();
    current = prRead({ checks: RED });
    sendMessage.mockImplementationOnce(async (...args) => {
      await watcher.setWatching(id, false);
      await admit(...args);
    });

    await watcher.sweep();

    expect(row(id)?.status).toBe('stopped');
    expect(JSON.parse(row(id)?.state ?? '{}').toldFailed).toEqual([]);
  });

  it('wakes at once when a paused watch is resumed on a PR that is still red', async () => {
    const { id } = watch({ status: 'paused' });
    current = prRead({ checks: RED });

    await watcher.setWatching(id, true);

    expect(row(id)?.status).toBe('watching');
    expect(sent).toHaveLength(1);
  });

  it('treats a busy refusal from admission as held, not as an error', async () => {
    watch();
    current = prRead({ checks: RED });
    sendMessage.mockRejectedValueOnce(new ChatBusyError());

    await watcher.sweep();
    await watcher.sweep();

    expect(sent).toHaveLength(1);
  });
});

describe('PrWatcher.autoWatch', () => {
  const autoWatch = () => watcher.autoWatch({ chatId: 'chat-1', subChatId: 'sub-1', prUrl: URL });

  it('watches a PR this account opened after the chat began, treating settled red as already seen', async () => {
    current = prRead({ checks: RED });

    await autoWatch();

    expect(listPrWatchRows(db).map((watched) => watched.status)).toEqual(['watching']);
    expect(sent).toHaveLength(0);
  });

  it.each([
    ['someone else opened it', () => (current = prRead({ author: 'other' }))],
    ['it predates the chat', () => (current = prRead({ createdAt: '2026-12-15T09:00:00Z' }))],
    ['it is already merged', () => (current = prRead({ state: 'MERGED' }))],
    ['auto-watch is off', () => setPreference(db, AUTO_WATCH_PREFERENCE, false)],
  ])('leaves it alone when %s', async (_reason, arrange) => {
    arrange();
    await autoWatch();
    expect(listPrWatchRows(db)).toEqual([]);
  });

  it('never takes over a PR another chat already watches', async () => {
    await db.insert(schema.chats).values({ id: 'chat-2', createdAt: CHAT_CREATED });
    await db.insert(schema.subChats).values({ id: 'sub-2', chatId: 'chat-2' });
    watch({ chatId: 'chat-2', subChatId: 'sub-2' });

    await autoWatch();

    expect(listPrWatchRows(db).map((watched) => watched.chatId)).toEqual(['chat-2']);
  });

  it('drops a chat’s watches with the chat', async () => {
    watch();
    await db.delete(schema.chats).where(eq(schema.chats.id, 'chat-1'));
    expect(listPrWatchRows(db)).toEqual([]);
  });
});
