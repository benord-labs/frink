import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as database from '../db';
import { getChatById } from '../db/repos/chats';
import { createProject } from '../db/repos/projects';
import { updateSubChatMessages } from '../db/repos/sub-chats';
import { deleteChatWithFlowQueueTasks } from '../db/repos/task-queries/chat-flow-cleanup';
import { type Chat, chats, subChats } from '../db/schema';
import { openTurns } from '../db/schema/limit-waits';
import { freshDb, type TestDb } from '../db/test-utils/fresh-db';
import * as shellEnv from '../git/shell-env';
import * as worktree from '../git/worktree';
import { persistFrinkOwnershipFlag } from '../git/worktree/ownership';
import * as limitWaits from '../limit-waits';
import { mobileCallers } from '../mobile/domain/context';
import * as sentry from '../sentry/init';
import * as client from '../socket/client';
import { tearDownChatWorktree } from '../trpc/routers/chats/teardown-worktree';
import type { LimitWait } from '../../../shared/types/limit-wait';
import { deleteDueChats, startTemporaryChats } from '.';

const HOUR = 3_600_000;
const ENV = { PATH: process.env.PATH ?? '', HOME: tmpdir() };

let base: string;
let repo: string;
let db: TestDb;
const told = vi.spyOn(client, 'broadcastToRenderer');
const remove = vi.fn<(input: { id: string; keepWorktree: boolean }) => Promise<null>>();
Object.assign(mobileCallers, { chats: { delete: remove } });

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {
    encoding: 'utf8',
    stdio: 'pipe',
  }).trim();
const commit = (cwd: string) => git(cwd, 'commit', '-q', '--allow-empty', '-m', 'work');

beforeEach(async () => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'frink-temporary-')));
  repo = join(base, 'repo');
  mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  commit(repo);
  db = freshDb();
  await createProject(db, { id: 'project', name: 'Project', path: repo });
  vi.spyOn(database, 'getDatabase').mockReturnValue(db);
  // The real one starts a login shell first.
  vi.spyOn(shellEnv, 'getGitEnv').mockResolvedValue(ENV);
  vi.spyOn(limitWaits, 'listLimitWaits').mockReturnValue([]);
  told.mockReset();
  // What Delete does to the database and the folder, without the app around it.
  remove.mockReset().mockImplementation(async ({ id, keepWorktree }) => {
    const chat = await getChatById(db, id);
    deleteChatWithFlowQueueTasks(db, id);
    if (chat && !keepWorktree) await tearDownChatWorktree(db, chat);
    return null;
  });
});
afterEach(() => rmSync(base, { recursive: true, force: true }));

type Seed = Partial<Chat> & { hours?: number };

/** A temporary chat whose last message is `hours` old. */
function seed(id: string, { hours = 25, ...chat }: Seed = {}) {
  db.insert(chats)
    .values({ id, projectId: 'project', isTemporary: true, ...chat })
    .run();
  const updatedAt = new Date(Date.now() - hours * HOUR);
  db.insert(subChats)
    .values({ id: `${id}-1`, chatId: id, updatedAt })
    .run();
}

/** The same in a worktree of its own, as Frink makes them. */
async function seedInWorktree(id: string): Promise<string> {
  const path = join(base, id);
  git(repo, 'worktree', 'add', '-q', '-b', id, path);
  await persistFrinkOwnershipFlag(repo, path, ENV);
  seed(id, { worktreePath: path, branch: id });
  return path;
}

const left = () =>
  db
    .select({ id: chats.id })
    .from(chats)
    .all()
    .map(({ id }) => id);

describe('deleteDueChats', () => {
  it('deletes a temporary chat a day after its last message, and tells the windows', async () => {
    seed('old');
    seed('recent', { hours: 23 });
    seed('ordinary', { isTemporary: false });
    seed('pinned', { pinnedAt: new Date() });
    seed('archived', { archivedAt: new Date() });

    await deleteDueChats();

    expect(left().sort()).toEqual(['archived', 'ordinary', 'pinned', 'recent']);
    expect(told.mock.calls).toEqual([['chats:deleted', { chatId: 'old' }]]);
  });

  it('keeps a chat that will carry on once its usage limit resets', async () => {
    seed('a');
    const resumeAt = Date.now() + HOUR;
    const wait: LimitWait = {
      chatId: 'a',
      subChatId: 'a',
      provider: 'claude-code',
      state: 'waiting',
      kind: 'continue',
      restart: null,
      resetsAt: resumeAt,
      resumeAt,
      keepsAwake: false,
    };
    vi.spyOn(limitWaits, 'listLimitWaits').mockReturnValue([wait]);
    await deleteDueChats();
    expect(left()).toEqual(['a']);
  });

  it('keeps a chat the last close cut off, which carries on a minute after Frink opens', async () => {
    vi.mocked(limitWaits.listLimitWaits).mockRestore();
    seed('a');
    await updateSubChatMessages(db, 'a-1', () => [
      { id: 'prompt', role: 'user', parts: [{ type: 'text', text: 'Write it' }] },
      { id: 'reply', role: 'assistant', parts: [] },
    ]);
    db.update(subChats)
      .set({ updatedAt: new Date(Date.now() - 25 * HOUR) })
      .run();
    const at = { startedAt: Date.now() - 25 * HOUR, seenAt: Date.now() };
    db.insert(openTurns)
      .values({ subChatId: 'a-1', messageId: 'reply', running: true, ...at })
      .run();

    limitWaits.carryOnAfterRestart(() => undefined);
    await deleteDueChats();

    expect(left()).toEqual(['a']);
  });

  it('removes the worktree and branch of a chat that left no work, without needing a remote', async () => {
    const path = await seedInWorktree('a');
    await deleteDueChats();
    expect(left()).toEqual([]);
    expect(existsSync(path)).toBe(false);
    expect(git(repo, 'branch', '--format=%(refname:short)')).toBe('main');
  });

  it.each<[string, (path: string) => void]>([
    ['uncommitted changes', (path) => writeFileSync(join(path, 'notes.txt'), 'mine')],
    ['commits only it has', commit],
    [
      'a worktree an agent made inside it',
      (path) => {
        writeFileSync(join(repo, '.git/info/exclude'), 'agents/');
        git(path, 'worktree', 'add', '-q', '--detach', 'agents/one');
      },
    ],
    [
      'commits it left on its own branch',
      (path) => {
        commit(path);
        git(path, 'checkout', '-q', '--detach', 'main');
      },
    ],
    [
      'commits only another chat has too',
      (path) => {
        commit(path);
        git(path, 'branch', 'other');
      },
    ],
  ])('keeps a chat whose worktree holds %s', async (_, work) => {
    work(await seedInWorktree('a'));
    await deleteDueChats();
    expect(left()).toEqual(['a']);
  });

  it('deletes a chat whose commits were pushed', async () => {
    const path = await seedInWorktree('a');
    commit(path);
    git(base, 'init', '-q', '--bare', 'remote.git');
    git(repo, 'remote', 'add', 'origin', join(base, 'remote.git'));
    git(path, 'push', '-q', 'origin', 'a');
    await deleteDueChats();
    expect(left()).toEqual([]);
  });

  it('never touches a folder Frink did not make', async () => {
    const own = join(base, 'own');
    git(repo, 'worktree', 'add', '-q', '-b', 'own', own);
    writeFileSync(join(own, 'notes.txt'), 'mine');
    seed('a', { worktreePath: own, branch: 'own' });
    seed('b', { worktreePath: repo, branch: 'main' });
    await deleteDueChats();
    expect(left()).toEqual([]);
    expect(existsSync(join(own, 'notes.txt'))).toBe(true);
  });

  it('keeps a chat that got a message while its worktree was read', async () => {
    await seedInWorktree('a');
    vi.spyOn(worktree, 'hasUncommittedChanges').mockImplementationOnce(async () => {
      db.update(subChats).set({ updatedAt: new Date() }).where(eq(subChats.chatId, 'a')).run();
      return false;
    });
    await deleteDueChats();
    expect(left()).toEqual(['a']);
  });

  it('reports a chat it could not delete, and goes on with the next', async () => {
    const report = vi.spyOn(sentry, 'captureMainException').mockReturnValue(undefined);
    seed('a');
    seed('b');
    remove.mockRejectedValueOnce(new Error('busy'));
    await deleteDueChats();
    expect(left()).toEqual(['a']);
    expect(report).toHaveBeenCalledWith(expect.any(Error), { surface: 'temporary-chats' });
  });
});

describe('startTemporaryChats', () => {
  afterEach(() => void vi.useRealTimers());

  it('deletes what is due when Frink opens, and again every hour', async () => {
    vi.useFakeTimers({ toFake: ['setInterval'] });
    seed('due at start');
    startTemporaryChats();
    await vi.waitFor(() => expect(left()).toEqual([]));

    seed('due later');
    vi.advanceTimersByTime(HOUR);
    await vi.waitFor(() => expect(left()).toEqual([]));
  });
});
