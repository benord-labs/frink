import { execFileSync } from 'node:child_process';
import {
  mkdtempSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as loginShell from '../../platform/login-shell-env';
import { findUnlandedWork } from './unlanded';

// Real git runs dozens of times here, which a busy machine takes seconds over.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const TEN_LINES = Array.from({ length: 10 }, (_, line) => `line ${line}\n`).join('');

let root: string;
let main: string;
let tree: string;

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=Frink', '-c', 'user.email=frink@example.com', ...args], {
    cwd,
    stdio: 'pipe',
  }).toString();
const write = (folder: string, file: string, text: string) =>
  writeFileSync(join(folder, file), text);

function commit(folder: string, message: string) {
  git(folder, 'add', '-A');
  git(folder, 'commit', '-qm', message);
}

/** Lands the branch the way a squash merge does: its content, none of its commits. */
function squashMerge() {
  git(main, 'merge', '--squash', '-q', 'work');
  git(main, 'commit', '-qm', 'squashed');
}

beforeEach(() => {
  // The person's login shell can take seconds to start, and git needs nothing from it here.
  vi.spyOn(loginShell, 'resolveLoginShellEnv').mockResolvedValue(null);
  root = realpathSync(mkdtempSync(join(tmpdir(), 'unlanded-')));
  main = join(root, 'main');
  tree = join(root, 'tree');
  git(root, 'init', '-q', '-b', 'main', main);
  write(main, 'app.txt', TEN_LINES);
  write(main, 'old.txt', 'old\n');
  commit(main, 'base');
  git(main, 'worktree', 'add', '-q', '-b', 'work', tree);
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe('findUnlandedWork', () => {
  it('finds nothing in an untouched worktree, however far the base has moved', async () => {
    write(main, 'app.txt', 'rewritten\n');
    commit(main, 'later');
    expect(await findUnlandedWork(tree, 'main')).toBeNull();
  });

  it('counts committed, edited, new and deleted files, and leaves git’s own files alone', async () => {
    write(tree, 'committed.txt', 'one\n');
    commit(tree, 'part one');
    write(tree, 'app.txt', `${TEN_LINES}more\n`);
    write(tree, 'new file ü.txt', 'two\n');
    rmSync(join(tree, 'old.txt'));
    symlinkSync(main, join(tree, 'link'));
    const index = git(tree, 'rev-parse', '--git-path', 'index').trim();
    const before = statSync(index).mtimeMs;

    const work = await findUnlandedWork(tree, 'main');
    expect(work?.files).toBe(4);
    expect(work?.touchedAt).toBeCloseTo(statSync(join(tree, 'new file ü.txt')).mtimeMs, -2);
    expect(statSync(index).mtimeMs).toBe(before);

    write(tree, 'app.txt', `${TEN_LINES}more still\n`);
    expect((await findUnlandedWork(tree, 'main'))?.state).not.toBe(work?.state);
  });

  it('sees squashed work as landed, even after the base edited the same lines again', async () => {
    write(tree, 'app.txt', TEN_LINES.replace('line 5', 'line five'));
    write(tree, 'feature.txt', 'feature\n');
    commit(tree, 'feature');
    squashMerge();
    expect(await findUnlandedWork(tree, 'main')).toBeNull();

    write(main, 'app.txt', TEN_LINES.replace('line 5', 'line V'));
    write(main, 'feature.txt', 'better feature\n');
    commit(main, 'later');
    expect(await findUnlandedWork(tree, 'main')).toBeNull();
  });

  it('sees work as landed when a revised version of it landed under the same name', async () => {
    write(tree, 'feature.txt', 'first draft\n');
    commit(tree, 'Add limits');
    write(main, 'feature.txt', 'after review\n');
    commit(main, 'Add limits (#7)');
    const later = new Date(Date.now() + 60_000);
    utimesSync(join(tree, 'feature.txt'), later, later);
    expect(await findUnlandedWork(tree, 'main')).toMatchObject({ files: 1 });

    const earlier = new Date(Date.now() - 60_000);
    utimesSync(join(tree, 'feature.txt'), earlier, earlier);
    expect(await findUnlandedWork(tree, 'main')).toBeNull();
  });

  it('checks one commit without its worktree', async () => {
    write(tree, 'feature.txt', 'feature\n');
    commit(tree, 'feature');
    const head = git(tree, 'rev-parse', 'HEAD').trim();
    git(main, 'worktree', 'remove', tree);
    expect(await findUnlandedWork(main, 'main', head)).toMatchObject({ files: 1 });
    squashMerge();
    expect(await findUnlandedWork(main, 'main', head)).toBeNull();
  });
});
