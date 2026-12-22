import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as database from '../../db';
import { chats, projects, subChatMessages, subChats } from '../../db/schema';
import { prWatches } from '../../db/schema/pr-watches';
import { freshDb, type TestDb } from '../../db/test-utils/fresh-db';
import * as loginShell from '../../platform/login-shell-env';
import { readAgentWorktrees } from '../store';
import { createLooseEnds } from '.';
import { noteAgentWorktrees } from './agent-worktrees';
import { scanLooseEnds } from './scan';

// Real git runs dozens of times here, which a busy machine takes seconds over.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const DAY = 86_400_000;
const NOBODY = new Set<string | null>();

let db: TestDb;
let root: string;
let shop: string;

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=Frink', '-c', 'user.email=frink@example.com', ...args], {
    cwd,
    stdio: 'pipe',
  });

/** Leaves `text` in a file last touched `days` ago. */
function leave(folder: string, text: string, days = 2) {
  const file = join(folder, 'limits.txt');
  writeFileSync(file, text);
  const at = new Date(Date.now() - days * DAY);
  utimesSync(file, at, at);
}

function addWorktree(name: string): string {
  const path = join(root, name);
  git(shop, 'worktree', 'add', '-q', '-b', name, path);
  return path;
}

type Seed = { days?: number; worktreePath?: string; prUrl?: string };

function seedChat(id: string, { days = 2, ...chat }: Seed = {}) {
  db.insert(chats)
    .values({ id, name: `Chat ${id}`, projectId: 'p', ...chat })
    .run();
  const updatedAt = new Date(Date.now() - days * DAY - 60_000);
  db.insert(subChats)
    .values({ id: `${id}-1`, chatId: id, updatedAt })
    .run();
  const parts = [{ type: 'text', text: 'Built it. Tell me which to pick up first.' }];
  db.insert(subChatMessages)
    .values({
      subChatId: `${id}-1`,
      seq: 0,
      message: JSON.stringify({ id: `${id}-m`, role: 'assistant', parts }),
    })
    .run();
}

/** `endedDaysAgo` null: the watch ended without keeping when its pull request did. */
function seedPr(
  chatId: string,
  phase: string,
  headSha: string | null,
  endedDaysAgo: number | null = 5,
  { headSeenAt = 0 } = {},
) {
  const isOpen = phase === 'ready' || endedDaysAgo === null;
  const endedAt = isOpen ? undefined : Date.now() - endedDaysAgo * DAY;
  const loop = { headSeenAt, toldFailed: [], toldConflict: false, pendingSince: null };
  const counts = { reviewsThrough: '', reviewIds: [], commentWakes: 0, fixRounds: 0 };
  db.insert(prWatches)
    .values({
      chatId,
      subChatId: `${chatId}-1`,
      prUrl: `https://github.com/o/shop/pull/${chatId}`,
      status: endedAt || endedDaysAgo === null ? 'ended' : 'watching',
      state: JSON.stringify({ startedAt: 0, headSha, ...loop, ...counts, baseline: false }),
      snapshot: JSON.stringify({ number: 7, title: '', phase, failing: [], ignored: [], endedAt }),
    })
    .run();
}

const titles = async () => (await scanLooseEnds()).map((end) => [end.chatId, end.title('N days')]);

beforeEach(() => {
  // The person's login shell can take seconds to start, and git needs nothing from it here.
  vi.spyOn(loginShell, 'resolveLoginShellEnv').mockResolvedValue(null);
  root = realpathSync(mkdtempSync(join(tmpdir(), 'loose-ends-')));
  shop = join(root, 'shop');
  git(root, 'init', '-q', '-b', 'main', shop);
  git(shop, 'commit', '-q', '--allow-empty', '-m', 'base');
  db = freshDb();
  vi.spyOn(database, 'getDatabase').mockReturnValue(db);
  db.insert(projects).values({ id: 'p', name: 'Shop', path: shop }).run();
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  vi.restoreAllMocks();
});

it('finds work in a quiet chat’s own worktree, and never in the shared project folder', async () => {
  const limits = addWorktree('limits');
  leave(limits, 'usage limits');
  leave(shop, 'someone else’s edits');
  seedChat('own', { worktreePath: limits });
  seedChat('shared', { worktreePath: shop });

  expect(await titles()).toEqual([['own', '1 changed file, untouched for N days']]);
});

it('leaves out recent work, an open pull request, and a folder another chat is using', async () => {
  for (const id of ['recent', 'edited', 'open', 'both']) {
    const path = addWorktree(id);
    leave(path, id, id === 'edited' ? 0 : 2);
    seedChat(id, { worktreePath: path, days: id === 'recent' ? 0 : 2 });
  }
  seedPr('open', 'ready', null);
  seedChat('user', { worktreePath: join(root, 'both'), days: 0 });

  expect(await titles()).toEqual([]);
});

it('treats a link the chat only mentioned as no pull request until its branch is pushed', async () => {
  const path = addWorktree('limits');
  leave(path, 'usage limits');
  seedChat('a', { worktreePath: path, prUrl: 'https://github.com/o/other/pull/1' });
  expect(await titles()).toHaveLength(1);

  git(shop, 'update-ref', 'refs/remotes/origin/limits', 'limits');
  expect(await titles()).toEqual([]);
});

it('leaves out what a merged pull request carried, but not work done since', async () => {
  const path = addWorktree('limits');
  leave(path, 'as first written, then revised in review');
  seedChat('a', { worktreePath: path });
  seedPr('a', 'merged', null, 1);
  expect(await titles()).toEqual([]);

  db.delete(prWatches).run();
  seedPr('a', 'merged', null, 3);
  expect(await titles()).toHaveLength(1);
});

it('finds work beside a pull request that ended before Frink kept when, but not what it carried', async () => {
  for (const [id, days] of [
    ['closed', 2],
    ['later', 2],
    ['carried', 4],
    ['stale', 2],
  ] as const) {
    const path = addWorktree(id);
    leave(path, id, days);
    seedChat(id, { worktreePath: path });
  }
  const pushed = { headSeenAt: Date.now() - 3 * DAY };
  seedPr('closed', 'closed', null, null, pushed);
  seedPr('later', 'merged', null, null, pushed);
  seedPr('carried', 'merged', null, null, pushed);
  // Frink stopped watching this one while it was still open.
  seedPr('stale', 'ready', null, null, pushed);

  expect((await titles()).sort()).toEqual([
    ['closed', '1 changed file, untouched for N days'],
    ['later', '1 changed file, untouched for N days'],
  ]);
});

it('lists a pull request closed in the last two weeks, unless its work landed anyway', async () => {
  const path = addWorktree('limits');
  leave(path, 'usage limits');
  git(path, 'add', '.');
  git(path, 'commit', '-qm', 'limits');
  const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: path }).toString().trim();
  seedChat('a', { worktreePath: path });
  seedPr('a', 'closed', head);
  seedChat('old');
  seedPr('old', 'closed', null, 20);
  expect(await titles()).toEqual([['a', 'Pull request #7 was closed N days ago without merging']]);

  git(shop, 'merge', '--squash', '-q', 'limits');
  git(shop, 'commit', '-qm', 'limits, another way');
  expect(await titles()).toEqual([]);
});

it('remembers a worktree an agent made, for the chat that made it first', async () => {
  const path = addWorktree('agent-made');
  leave(path, 'usage limits');
  const shell = (command: string) => [{ type: 'tool-Bash', input: { command } }];
  seedChat('maker');
  seedChat('visitor');
  await noteAgentWorktrees({ chatId: 'visitor', parts: shell(`cd ${path} && git status`) });
  expect(readAgentWorktrees()).toEqual({});
  const add = 'NAME=agent-made; git worktree add -b x "../$NAME"';
  await noteAgentWorktrees({ chatId: 'maker', parts: shell(add) });
  await noteAgentWorktrees({ chatId: 'visitor', parts: shell(add) });

  expect(await titles()).toEqual([['maker', '1 changed file, untouched for N days']]);
  git(shop, 'worktree', 'remove', '--force', path);
  expect(await titles()).toEqual([]);
  expect(readAgentWorktrees()).toEqual({});
});

it('shows three at most, never waiting for git, and hides what is not needed until it changes', async () => {
  for (const id of ['a', 'b', 'c', 'd', 'e']) seedChat(id);
  const end = (chatId: string, state = 'as it was') => ({
    key: `unfinished:/${chatId}`,
    chatId,
    state,
    since: Date.now() - 3 * DAY,
    title: (age: string) => `2 changed files, untouched for ${age}`,
    toChat: `There is unfinished work in /${chatId}.`,
  });
  const changed = vi.fn();
  const scan = vi.fn(async () => ['a', 'b', 'c', 'd', 'e'].map((id) => end(id)));
  const looseEnds = createLooseEnds(changed, scan);
  const shown = () => looseEnds.read(new Set(['b'])).map(({ row }) => row.chatId);

  expect(shown()).toEqual([]);
  await vi.waitFor(() => expect(changed).toHaveBeenCalledOnce());
  expect(shown()).toEqual(['a', 'c', 'd']);
  expect(looseEnds.read(NOBODY)[0]).toMatchObject({
    row: { kind: 'unfinished', title: '2 changed files, untouched for 3 days' },
    action: { kind: 'send' },
  });
  expect(looseEnds.read(NOBODY)[0]?.row.options[0]).toMatch(/unfinished work in \/a.*Stop before/);
  expect(scan).toHaveBeenCalledOnce();

  expect(looseEnds.dismiss('ask:a-1')).toBe(false);
  expect(looseEnds.dismiss('unfinished:/a')).toBe(true);
  expect(shown()).toEqual(['c', 'd', 'e']);

  const later = createLooseEnds(changed, async () => [end('a', 'changed since')]);
  later.read(NOBODY);
  await vi.waitFor(() => expect(later.read(NOBODY)).toHaveLength(1));
});
