import { execSync } from 'node:child_process';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isPathCommittable } from './git-utils';
import { getGitRemoteInfo } from './index';

describe('isPathCommittable', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'git-committable-'));
  });
  afterEach(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('not a git repo → false (machine-local, no warning)', async () => {
    expect(await isPathCommittable(dir, '.claude/skills')).toBe(false);
  });

  it('git repo + path NOT gitignored → true (a copy here would be committable)', async () => {
    execSync('git init -q', { cwd: dir });
    expect(await isPathCommittable(dir, '.claude/skills')).toBe(true);
  });

  it('git repo + path gitignored → false (effectively machine-local)', async () => {
    execSync('git init -q', { cwd: dir });
    await fs.writeFile(path.join(dir, '.gitignore'), '.claude/\n');
    expect(await isPathCommittable(dir, '.claude/skills')).toBe(false);
  });
});

describe('getGitRemoteInfo', () => {
  const NO_REMOTE = {
    remoteUrl: null,
    normalizedUrl: null,
    provider: null,
    owner: null,
    repo: null,
  };
  let dir: string;
  beforeEach(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'git remote info '));
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    await fs.rm(dir, { recursive: true, force: true });
  });

  it('is empty for a folder that is not a repo', async () => {
    expect(await getGitRemoteInfo(dir)).toEqual(NO_REMOTE);
  });

  it('is empty for a repo without an origin', async () => {
    execSync('git init -q', { cwd: dir });
    expect(await getGitRemoteInfo(dir)).toEqual(NO_REMOTE);
  });

  // On Windows a command shell would run the repo's own git.bat, so there must be no shell at all.
  it('reads origin in a path with spaces without starting a command shell', async () => {
    execSync('git init -q && git remote add origin https://github.com/acme/app.git', { cwd: dir });
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32');
    vi.stubEnv('comspec', path.join(dir, 'no-such-shell.exe'));

    expect(await getGitRemoteInfo(dir)).toMatchObject({
      remoteUrl: 'https://github.com/acme/app.git',
      provider: 'github',
      owner: 'acme',
      repo: 'app',
    });
  });
});
