import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as shellEnv from '../shell-env';
import { isFrinkManagedWorktree } from './ownership';

/** Read once for each answer that comes from git. */
const gitEnv = vi
  .spyOn(shellEnv, 'getGitEnv')
  .mockResolvedValue({ PATH: process.env.PATH ?? '', HOME: tmpdir() });

describe('isFrinkManagedWorktree', () => {
  let base: string;
  let worktree: string;
  let gitDir: string;

  beforeEach(() => {
    gitEnv.mockClear();
    base = realpathSync(mkdtempSync(join(tmpdir(), 'frink-ownership-')));
    const repo = join(base, 'repo');
    worktree = join(base, 'wt');
    gitDir = join(repo, '.git', 'worktrees', 'wt');
    const git = (...args: string[]) => execFileSync('git', args, { stdio: 'pipe' });
    git('init', '-q', repo);
    const identity = ['-c', 'user.name=t', '-c', 'user.email=t@t'];
    git('-C', repo, ...identity, 'commit', '-q', '--allow-empty', '-m', 'init');
    git('-C', repo, 'worktree', 'add', '-q', '-b', 'wt', worktree);
    git('-C', repo, 'config', 'extensions.worktreeConfig', 'true');
  });

  afterEach(() => rmSync(base, { recursive: true, force: true }));

  it('answers for a worktree without the marker without starting git', async () => {
    expect(await isFrinkManagedWorktree(worktree)).toBe(false);
    writeFileSync(join(gitDir, 'config.worktree'), '[core]\n\thooksPath = .husky/_\n');
    expect(await isFrinkManagedWorktree(worktree)).toBe(false);
    expect(gitEnv).not.toHaveBeenCalled();
  });

  it('finds the marker in any spelling git accepts, through a relative pointer', async () => {
    writeFileSync(join(gitDir, 'config.worktree'), '[FRINK]\n\tManaged = yes\n');
    writeFileSync(join(worktree, '.git'), `gitdir: ${relative(worktree, gitDir)}\n`);
    expect(await isFrinkManagedWorktree(worktree)).toBe(true);
  });

  it('leaves the answer to git when the file mentions the marker but does not set it', async () => {
    writeFileSync(join(gitDir, 'config.worktree'), '# [frink] managed = true\n');
    expect(await isFrinkManagedWorktree(worktree)).toBe(false);
    expect(gitEnv).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['the marker file cannot be read', () => mkdirSync(join(gitDir, 'config.worktree'))],
    ['the git dir is missing', () => rmSync(gitDir, { recursive: true })],
    ['.git is no pointer', () => writeFileSync(join(worktree, '.git'), 'nonsense\n')],
    ['.git is missing', () => rmSync(join(worktree, '.git'))],
  ])('leaves the answer to git when %s', async (_case, damage) => {
    damage();
    expect(await isFrinkManagedWorktree(worktree)).toBe(false);
    expect(gitEnv).toHaveBeenCalledTimes(1);
  });
});
