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
type Payload = SendArgs[0];

let db: TestDb;
let now: number;
let current: PrRead;
let base: BaseChecks;
let busy: boolean;
let sent: Payload[];
let sendMessage: Mock<PrWatcherDeps['sendMessage']>;
let watcher: PrWatcher;

function transcript(): string[] {
  return db
    .select()
    .from(schema.subChatMessages)
    .where(eq(schema.subChatMessages.subChatId, 'sub-1'))
    .all()
    .map((row) => JSON.parse(row.message).id);
}

function persist(id: string, role = 'user') {
  const seq = transcript().length;
  db.insert(schema.subChatMessages)
    .values({ subChatId: 'sub-1', seq, message: JSON.stringify({ id, role, parts: [] }) })
    .run();
}

// Mirrors the real admission: a saved id is a duplicate, then beforeSend runs, then the save.
async function admit(...[payload, options]: SendArgs): Promise<void> {
  if (transcript().includes(payload.userMessage.id)) throw new DuplicateMessageError();
  await options?.beforeSend?.();
  persist(payload.userMessage.id);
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
const told = (id: string) => JSON.parse(row(id)?.state ?? '{}');

beforeEach(async () => {
  db = freshDb();
  now = Date.parse('2026-12-16T12:00:00Z');
  current = prRead();
  base = { failing: [], pending: [] };
  busy = false;
  sent = [];
  sendMessage = vi.fn(admit);
  watcher = new PrWatcher(deps());
  await db.insert(schema.claudeCodeCredentials).values({ id: 'acc-1', type: 'claude-code' });
  await db
    .insert(schema.projects)
    .values({ id: 'proj-1', name: 'R', path: '/tmp/r', gitOwner: 'o', gitRepo: 'r' });
  await db.insert(schema.chats).values({
    id: 'chat-1',
    projectId: 'proj-1',
    accountId: 'acc-1',
    createdAt: CHAT_CREATED,
  });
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
    expect(told(id)).toMatchObject({ toldFailed: ['lint'], fixRounds: 1 });
  });

  it('holds news while the chat is busy without losing its timers, then delivers once free', async () => {
    const { id } = watch();
    current = prRead({
      headSha: 'bbb2222',
      mergeable: 'CONFLICTING',
      checks: [...RED, check('e2e', 'pending')],
    });
    busy = true;
    const heldAt = now;
    await watcher.sweep();
    expect(sent).toHaveLength(0);
    expect(told(id)).toMatchObject({
      headSha: 'bbb2222',
      pendingSince: heldAt,
      toldConflict: false,
    });

    busy = false;
    now += 46 * 60_000;
    await watcher.sweep();
    expect(sent).toHaveLength(1);
    expect(sent[0].userMessage.parts[0].text).toContain('1 check failed');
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

  it('counts a saved wake as delivered only when the agent replied to it', async () => {
    const { id } = watch();
    current = prRead({ checks: RED });
    sendMessage.mockImplementationOnce(async (...args) => {
      await admit(...args);
      persist('reply', 'assistant');
      throw new Error('process exited before acknowledging');
    });

    await watcher.sweep();
    expect(told(id).toldFailed).toEqual([]);
    await watcher.sweep();

    expect(sent).toHaveLength(1);
    expect(told(id).toldFailed).toEqual(['lint']);
  });

  it('pauses with a reason when a saved wake never started the agent', async () => {
    const { id } = watch();
    current = prRead({ checks: RED });
    sendMessage.mockImplementationOnce(async (...args) => {
      await admit(...args);
      throw new Error('Could not start chat.');
    });

    await watcher.sweep();
    await watcher.sweep();

    expect(row(id)?.status).toBe('paused');
    expect(row(id)?.snapshot).toContain("didn't start");
  });

  it('holds the wake, unsaved, while the chat has no login', async () => {
    const { id } = watch();
    await db.update(schema.chats).set({ accountId: null }).where(eq(schema.chats.id, 'chat-1'));
    current = prRead({ checks: RED });

    await watcher.sweep();

    expect(transcript()).toEqual([]);
    expect(row(id)?.status).toBe('watching');
    expect(row(id)?.snapshot).toContain('login was removed');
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

  it('sends nothing once Stop lands while a wake is being prepared', async () => {
    const { id } = watch();
    current = prRead({ checks: RED });
    sendMessage.mockImplementationOnce(async (...args) => {
      await watcher.setWatching(id, false);
      await admit(...args);
    });

    await watcher.sweep();

    expect(transcript()).toEqual([]);
    expect(row(id)?.status).toBe('stopped');
    expect(told(id).toldFailed).toEqual([]);
  });

  it('lets a Resume during a sweep win over what that sweep read', async () => {
    const { id } = watch({
      state: JSON.stringify({
        ...initialWatchState(now, false),
        headSha: 'aaa1111',
        toldFailed: ['lint'],
      }),
    });
    current = prRead({ checks: RED });
    const watcherDeps = deps();
    let reads = 0;
    watcherDeps.readPullRequest = vi.fn(async () => {
      reads += 1;
      if (reads === 1) {
        await watcher.setWatching(id, false);
        now += 1;
        void watcher.setWatching(id, true);
      }
      return current;
    });
    watcher = new PrWatcher(watcherDeps);

    await watcher.sweep();
    await watcher.sweep();

    expect(sent).toHaveLength(1);
    expect(told(id).toldFailed).toEqual(['lint']);
  });

  it('wakes again for the same news after a Resume, and at once when the PR is still red', async () => {
    const { id } = watch();
    current = prRead({ checks: RED });
    await watcher.sweep();

    await watcher.setWatching(id, false);
    now += 1;
    await watcher.setWatching(id, true);

    expect(sent).toHaveLength(2);
    expect(sent[0].userMessage.id).not.toBe(sent[1].userMessage.id);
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

describe('PrWatcher at a merge', () => {
  it('ends the watch without base branch checks, which a merged stack may have deleted', async () => {
    const { id } = watch();
    current = prRead({ state: 'MERGED' });
    const watcherDeps = deps();
    watcherDeps.readBaseChecks = vi.fn(async () => {
      throw new GhReadError('not-found', 'No commit found for the base branch.');
    });
    watcher = new PrWatcher(watcherDeps);

    await watcher.sweep();

    expect(row(id)?.status).toBe('ended');
    expect(sent).toHaveLength(0);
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

  it('reports checks that were still running at the first read once they fail', async () => {
    current = prRead({ checks: [check('lint', 'pending')] });
    await autoWatch();

    current = prRead({ checks: RED });
    await watcher.sweep();

    expect(sent).toHaveLength(1);
  });

  it('keeps a link while GitHub is unreachable, and watches it once GitHub answers', async () => {
    const watcherDeps = deps();
    let offline = true;
    watcherDeps.readPullRequest = vi.fn(async () => {
      if (offline) throw new GhReadError('offline', "Frink couldn't reach GitHub.");
      return current;
    });
    watcher = new PrWatcher(watcherDeps);

    await autoWatch();
    expect(listPrWatchRows(db).map((watched) => watched.status)).toEqual(['pending']);

    offline = false;
    await watcher.sweep();
    expect(listPrWatchRows(db).map((watched) => watched.status)).toEqual(['watching']);
  });

  it.each([
    ['someone else opened it', () => (current = prRead({ author: 'other' }))],
    ['it predates the chat', () => (current = prRead({ createdAt: '2026-12-15T09:00:00Z' }))],
    ['it is already merged', () => (current = prRead({ state: 'MERGED' }))],
    ['it is in another repository', () => (current = prRead({ repo: 'someone/else' }))],
    ['auto-watch is off', () => setPreference(db, AUTO_WATCH_PREFERENCE, false)],
  ])('leaves it alone when %s', async (_reason, arrange) => {
    arrange();
    await autoWatch();
    expect(listPrWatchRows(db)).toEqual([]);
  });

  it("reads a link that is not the chat's own PR only once, and another repository's never", async () => {
    const watcherDeps = deps();
    watcher = new PrWatcher(watcherDeps);
    current = prRead({ author: 'other' });

    await autoWatch();
    await autoWatch();
    await watcher.autoWatch({
      chatId: 'chat-1',
      subChatId: 'sub-1',
      prUrl: 'https://github.com/someone/else/pull/7',
    });

    expect(watcherDeps.readPullRequest).toHaveBeenCalledTimes(1);
  });

  it('skips the repository match for a project that records no GitHub repository', async () => {
    await db
      .update(schema.projects)
      .set({ gitOwner: null, gitRepo: null })
      .where(eq(schema.projects.id, 'proj-1'));
    current = prRead({ repo: 'someone/else' });

    await autoWatch();

    expect(listPrWatchRows(db).map((watched) => watched.status)).toEqual(['watching']);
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
