import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FORCED_REFRESH_MIN_INTERVAL_MS,
  LoginShellEnvResolver,
  refreshLoginShellEnv,
  resolveLoginShellEnv,
  setLoginShellEnvResolver,
} from '../platform/login-shell-env';
import {
  detectWorktreeConfig,
  executeWorktreeSetup,
  SETUP_COMMAND_NOT_FOUND_HINT,
  updateWorktreeConfig,
  type WorktreeConfig,
} from './worktree-config';

const tempDirs: string[] = [];

async function createTempProjectDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'frink-worktree-config-'));
  tempDirs.push(dir);
  return dir;
}

async function writeFrinkConfig(projectPath: string, config: WorktreeConfig): Promise<void> {
  await writeFrinkFile(projectPath, JSON.stringify(config, null, 2));
}

/** Writes raw file text, for the hand-edited shapes a typed config can't express. */
async function writeFrinkFile(projectPath: string, content: string): Promise<string> {
  const frinkPath = join(projectPath, '.frink', 'worktrees.json');
  await mkdir(dirname(frinkPath), { recursive: true });
  await writeFile(frinkPath, content, 'utf-8');
  return frinkPath;
}

/** Setup waits for the login shell first; answer it from a fake shell, never the real profile. */
function loginShellAnswers(path: string): void {
  setLoginShellEnvResolver(
    new LoginShellEnvResolver({
      spawnShell: async () => ({ ok: true, env: { PATH: path } }),
      extendPath: (p) => p ?? '',
    }),
  );
}

beforeEach(() => {
  vi.stubEnv('PATH', process.env.PATH ?? '');
  loginShellAnswers(process.env.PATH ?? '');
});

afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('detectWorktreeConfig', () => {
  it('prefers .frink/worktrees.json when present', async () => {
    const projectPath = await createTempProjectDir();
    const frinkPath = join(projectPath, '.frink', 'worktrees.json');

    await mkdir(dirname(frinkPath), { recursive: true });
    await writeFile(
      frinkPath,
      JSON.stringify({ 'setup-worktree': ['bun install'] }, null, 2),
      'utf-8',
    );

    const detected = await detectWorktreeConfig(projectPath);

    expect(detected.source).toBe('frink');
    expect(detected.path).toBe(frinkPath);
    expect(detected.config).toEqual({ 'setup-worktree': ['bun install'] });
  });

  it('returns null when no worktree config exists', async () => {
    const projectPath = await createTempProjectDir();

    const detected = await detectWorktreeConfig(projectPath);

    expect(detected).toEqual({
      config: null,
      path: null,
      source: null,
    });
  });

  // Windows editors (PowerShell 5.1, VS Code "UTF-8 with BOM") prefix a byte-order mark.
  it('reads a file saved with a UTF-8 byte-order mark', async () => {
    const projectPath = await createTempProjectDir();
    await writeFrinkFile(
      projectPath,
      `\uFEFF${JSON.stringify({ 'setup-worktree': ['bun install'] })}`,
    );

    expect((await detectWorktreeConfig(projectPath)).config).toEqual({
      'setup-worktree': ['bun install'],
    });
  });

  it.each<[string, string]>([
    ['a trailing comma', '{ "setup-worktree": ["bun install"], }'],
    ['a top-level list', '["bun install"]'],
    ['an empty file', ''],
    ['a single-string command', '{ "setup-worktree": "bun install" }'],
    ['a non-string command', '{ "setup-worktree": ["bun install", 42] }'],
    ['a non-string location', '{ "worktree-base-path": 5 }'],
  ])('flags a file with %s as unreadable rather than missing', async (_problem, content) => {
    const projectPath = await createTempProjectDir();
    const frinkPath = await writeFrinkFile(projectPath, content);

    expect(await detectWorktreeConfig(projectPath)).toEqual({
      config: null,
      path: frinkPath,
      source: 'frink',
      unreadable: true,
    });
  });
});

describe('updateWorktreeConfig', () => {
  it('creates .frink/worktrees.json with the given keys', async () => {
    const projectPath = await createTempProjectDir();

    const result = await updateWorktreeConfig(projectPath, { 'setup-worktree': ['bun install'] });
    const expectedPath = join(projectPath, '.frink', 'worktrees.json');

    expect(result.path).toBe(expectedPath);
    expect(JSON.parse(await readFile(expectedPath, 'utf-8'))).toEqual({
      'setup-worktree': ['bun install'],
    });
  });

  // The file is shared and often committed: a one-field save must not delete the rest of it,
  // including edits another writer (an agent, git pull) made after the form loaded.
  it('changes only the given keys and keeps everything else in the file', async () => {
    const projectPath = await createTempProjectDir();
    const frinkPath = await writeFrinkFile(
      projectPath,
      JSON.stringify({ $schema: './schema.json', 'setup-worktree': ['bun install', 'cp .env'] }),
    );

    await updateWorktreeConfig(projectPath, { 'worktree-base-path': '/tmp/worktrees' });

    expect(JSON.parse(await readFile(frinkPath, 'utf-8'))).toEqual({
      $schema: './schema.json',
      'setup-worktree': ['bun install', 'cp .env'],
      'worktree-base-path': '/tmp/worktrees',
    });
  });

  it('removes a key saved as empty', async () => {
    const projectPath = await createTempProjectDir();
    const frinkPath = await writeFrinkFile(
      projectPath,
      JSON.stringify({ 'setup-worktree': ['bun install'], 'worktree-base-path': '/tmp/wt' }),
    );

    await updateWorktreeConfig(projectPath, { 'setup-worktree': [], 'worktree-base-path': '' });

    expect(JSON.parse(await readFile(frinkPath, 'utf-8'))).toEqual({});
  });

  // Rewriting a file Frink could not parse would silently replace the user's content.
  it('refuses to overwrite a file it cannot read', async () => {
    const projectPath = await createTempProjectDir();
    const content = '{ "setup-worktree": ["bun install"], }';
    const frinkPath = await writeFrinkFile(projectPath, content);

    await expect(
      updateWorktreeConfig(projectPath, { 'setup-worktree': ['bun ci'] }),
    ).rejects.toThrow("Frink couldn't read .frink/worktrees.json");
    expect(await readFile(frinkPath, 'utf-8')).toBe(content);
  });

  // A write that silently reports success is indistinguishable from one that never landed.
  it('rejects when the file cannot be written', async () => {
    const projectPath = await createTempProjectDir();
    await writeFile(join(projectPath, '.frink'), 'not a directory', 'utf-8');

    await expect(
      updateWorktreeConfig(projectPath, { 'setup-worktree': ['bun install'] }),
    ).rejects.toThrow();
  });
});

describe('executeWorktreeSetup', () => {
  it('runs the configured commands in the worktree', async () => {
    const projectPath = await createTempProjectDir();
    const worktreePath = await createTempProjectDir();
    await writeFrinkConfig(projectPath, { 'setup-worktree': ['echo hello > ran.txt'] });

    const result = await executeWorktreeSetup(worktreePath, projectPath);

    expect(result.success).toBe(true);
    expect(result.commandsRun).toBe(1);
    expect((await readFile(join(worktreePath, 'ran.txt'), 'utf-8')).trim()).toBe('hello');
  });

  // An unreadable config says why setup was skipped, but must not fail (and so roll back) the
  // worktree the way a failing setup command does.
  it('skips setup for an unreadable config, saying why, without failing', async () => {
    const projectPath = await createTempProjectDir();
    const worktreePath = await createTempProjectDir();
    await writeFrinkFile(projectPath, '{ "setup-worktree": "bun install" }');

    const result = await executeWorktreeSetup(worktreePath, projectPath);

    expect(result.success).toBe(true);
    expect(result.commandsRun).toBe(0);
    expect(result.output).toEqual([
      expect.stringContaining("Frink couldn't read .frink/worktrees.json"),
    ]);
  });

  it('reports failure when a command exits non-zero', async () => {
    const projectPath = await createTempProjectDir();
    const worktreePath = await createTempProjectDir();
    await writeFrinkConfig(projectPath, { 'setup-worktree': ['exit 3'] });

    const result = await executeWorktreeSetup(worktreePath, projectPath);

    expect(result.success).toBe(false);
    expect(result.errors[0]).toContain('exit 3');
  });

  it("leads the error with the command's own stderr, ahead of the command text (sc-4724)", async () => {
    const projectPath = await createTempProjectDir();
    const worktreePath = await createTempProjectDir();
    const cmd = 'frink-no-such-binary-4724 install';
    await writeFrinkConfig(projectPath, { 'setup-worktree': [cmd] });

    const result = await executeWorktreeSetup(worktreePath, projectPath);

    expect(result.success).toBe(false);
    const [firstLine] = result.errors[0].split('\n');
    expect(firstLine).toMatch(/not found/);
    expect(firstLine).toContain('(exit 127)');
    expect(firstLine.indexOf('not found')).toBeLessThan(firstLine.indexOf('while running'));
    expect(firstLine.endsWith(`while running: ${cmd}`)).toBe(true);
  });

  it('strips terminal colour codes from the stderr it reports', async () => {
    // bun and pnpm colour their errors; escape codes in a flow node error are unreadable noise.
    const projectPath = await createTempProjectDir();
    const worktreePath = await createTempProjectDir();
    await writeFrinkConfig(projectPath, {
      'setup-worktree': ["printf '\\033[31merror:\\033[0m lockfile had changes\\n' >&2; exit 1"],
    });

    const result = await executeWorktreeSetup(worktreePath, projectPath);

    expect(result.errors[0]).toMatch(/^error: lockfile had changes \(exit 1\)/);
    expect(result.errors[0]).not.toContain('\u001b');
  });

  it('keeps the last stderr lines of a noisy failure, bounded, so the cause survives the 500-char node error', async () => {
    const projectPath = await createTempProjectDir();
    const worktreePath = await createTempProjectDir();
    await writeFrinkConfig(projectPath, {
      'setup-worktree': [
        'i=0; while [ $i -lt 80 ]; do echo "warn: peer dependency $i is unmet" >&2; i=$((i+1)); done; echo \'error: EACCES /usr/lib\' >&2; exit 2',
      ],
    });

    const result = await executeWorktreeSetup(worktreePath, projectPath);

    const cause = result.errors[0].split(' — while running: ')[0];
    expect(cause).toContain('error: EACCES /usr/lib (exit 2)');
    expect(cause.length).toBeLessThanOrEqual(320);
  });

  it('runs commands on process.env PATH once the login-shell environment is ready (sc-4724)', async () => {
    const projectPath = await createTempProjectDir();
    const worktreePath = await createTempProjectDir();
    const binDir = await createTempProjectDir();
    await writeFile(join(binDir, 'frink-shell-only-tool'), '#!/bin/sh\necho from-shell-path\n', {
      mode: 0o755,
    });
    await writeFrinkConfig(projectPath, { 'setup-worktree': ['frink-shell-only-tool'] });
    // The tool is only on the login shell's PATH, not the launch PATH.
    loginShellAnswers(`${binDir}:${process.env.PATH}`);

    const result = await executeWorktreeSetup(worktreePath, projectPath);

    expect(result.errors).toEqual([]);
    expect(result.output).toContain('from-shell-path');
  });

  it('finds a tool installed while Frink runs on the next setup, without a restart (sc-4772)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const projectPath = await createTempProjectDir();
    const worktreePath = await createTempProjectDir();
    const binDir = await createTempProjectDir();
    await writeFrinkConfig(projectPath, { 'setup-worktree': ['frink-new-tool-4772'] });
    const launchPath = process.env.PATH ?? '';
    const profile = { PATH: launchPath };
    setLoginShellEnvResolver(
      new LoginShellEnvResolver({
        spawnShell: async () => ({ ok: true, env: { PATH: profile.PATH } }),
        extendPath: (p) => p ?? '',
      }),
    );
    await resolveLoginShellEnv();

    // Later, the user installs the tool into a new directory their profile puts on PATH.
    vi.advanceTimersByTime(FORCED_REFRESH_MIN_INTERVAL_MS);
    await writeFile(join(binDir, 'frink-new-tool-4772'), '#!/bin/sh\necho new-tool\n', {
      mode: 0o755,
    });
    profile.PATH = `${binDir}:${launchPath}`;

    // Setup runs on the env read before the install: not found, and says a retry will re-read it.
    const first = await executeWorktreeSetup(worktreePath, projectPath);
    expect(first.errors[0]).toContain('(exit 127)');
    expect(first.output).toContain(SETUP_COMMAND_NOT_FOUND_HINT);

    await refreshLoginShellEnv(); // joins the refresh the failure started
    const retry = await executeWorktreeSetup(worktreePath, projectPath);

    expect(retry.errors).toEqual([]);
    expect(retry.output).toContain('new-tool');
  });

  it('skips remaining commands once the signal aborts', async () => {
    const projectPath = await createTempProjectDir();
    const worktreePath = await createTempProjectDir();
    await writeFrinkConfig(projectPath, { 'setup-worktree': ['echo one', 'echo two'] });

    const controller = new AbortController();
    controller.abort();
    const result = await executeWorktreeSetup(worktreePath, projectPath, {
      signal: controller.signal,
    });

    expect(result.commandsRun).toBe(0);
    expect(result.success).toBe(false);
    expect(result.errors[0]).toContain('Cancelled before');
  });

  it('stops once the aggregate budget is exhausted', async () => {
    const projectPath = await createTempProjectDir();
    const worktreePath = await createTempProjectDir();
    await writeFrinkConfig(projectPath, { 'setup-worktree': ['sleep 0.2', 'echo never'] });

    const result = await executeWorktreeSetup(worktreePath, projectPath, { budgetMs: 100 });

    expect(result.success).toBe(false);
    expect(result.errors.some((e) => e.includes('budget exhausted') || e.includes('sleep'))).toBe(
      true,
    );
    expect(result.output).not.toContain('$ echo never');
  });

  it('skips setup without failing when there is no worktree config', async () => {
    const projectPath = await createTempProjectDir();
    const worktreePath = await createTempProjectDir();

    const result = await executeWorktreeSetup(worktreePath, projectPath);

    expect(result.success).toBe(true);
    expect(result.commandsRun).toBe(0);
    expect(result.output).toEqual(['No worktree config found, skipping setup']);
  });

  it('skips setup without failing when every configured command is blank', async () => {
    const projectPath = await createTempProjectDir();
    const worktreePath = await createTempProjectDir();
    await writeFrinkConfig(projectPath, { 'setup-worktree': ['  ', ''] });

    const result = await executeWorktreeSetup(worktreePath, projectPath);

    expect(result.success).toBe(true);
    expect(result.commandsRun).toBe(0);
    expect(result.output).toEqual(['No setup commands configured']);
  });

  it("records a passing command's stdout and stderr after the command line", async () => {
    const projectPath = await createTempProjectDir();
    const worktreePath = await createTempProjectDir();
    const cmd = 'echo out; echo warn >&2';
    await writeFrinkConfig(projectPath, { 'setup-worktree': [cmd] });

    const result = await executeWorktreeSetup(worktreePath, projectPath);

    expect(result.success).toBe(true);
    expect(result.output).toEqual([`$ ${cmd}`, 'out', '[stderr] warn']);
  });

  it('reports cancellation, not the budget, when both stop the next command', async () => {
    const projectPath = await createTempProjectDir();
    const worktreePath = await createTempProjectDir();
    await writeFrinkConfig(projectPath, { 'setup-worktree': ['echo one'] });

    const controller = new AbortController();
    controller.abort();
    const result = await executeWorktreeSetup(worktreePath, projectPath, {
      signal: controller.signal,
      budgetMs: 0,
    });

    expect(result.errors).toEqual(['Cancelled before: echo one']);
    expect(result.output).toEqual([]);
  });

  // Catches cwd and ROOT_WORKTREE_PATH being swapped: both are plain strings on the command context.
  it('exposes the main repo as ROOT_WORKTREE_PATH while running in the worktree', async () => {
    const projectPath = await createTempProjectDir();
    const worktreePath = await createTempProjectDir();
    await writeFrinkConfig(projectPath, {
      'setup-worktree': ['echo "$ROOT_WORKTREE_PATH" > root.txt'],
    });

    const result = await executeWorktreeSetup(worktreePath, projectPath);

    expect(result.errors).toEqual([]);
    expect((await readFile(join(worktreePath, 'root.txt'), 'utf-8')).trim()).toBe(projectPath);
  });

  // With it set, cmd.exe refuses a bare `setup.bat` that sits in the worktree.
  it('leaves out the variable that stops Windows running programs in the current folder', async () => {
    vi.stubEnv('NoDefaultCurrentDirectoryInExePath', '1');
    const projectPath = await createTempProjectDir();
    await writeFrinkConfig(projectPath, {
      'setup-worktree': ['echo "${NoDefaultCurrentDirectoryInExePath-unset}"'],
    });

    const result = await executeWorktreeSetup(projectPath, projectPath);

    expect(result.output.at(-1)).toBe('unset');
  });

  it('keeps running later commands after one fails', async () => {
    const projectPath = await createTempProjectDir();
    const worktreePath = await createTempProjectDir();
    await writeFrinkConfig(projectPath, { 'setup-worktree': ['exit 1', 'echo after'] });

    const result = await executeWorktreeSetup(worktreePath, projectPath);

    expect(result.success).toBe(false);
    expect(result.errors).toHaveLength(1);
    expect(result.commandsRun).toBe(1);
    expect(result.output).toContain('after');
  });

  // The budget test above passes even with no exec timeout: its sleep ends on its own. This one
  // would hang for the full sleep if the remaining budget never reached the exec timeout.
  it('kills a command that outlives the remaining budget', async () => {
    const projectPath = await createTempProjectDir();
    const worktreePath = await createTempProjectDir();
    await writeFrinkConfig(projectPath, { 'setup-worktree': ['exec sleep 10'] });

    const startedAt = Date.now();
    const result = await executeWorktreeSetup(worktreePath, projectPath, { budgetMs: 300 });

    expect(Date.now() - startedAt).toBeLessThan(5_000);
    expect(result.errors).toEqual(['Command failed (timed out) — while running: exec sleep 10']);
  });

  it('cancels the running command when the signal aborts mid-command, then skips the rest', async () => {
    const projectPath = await createTempProjectDir();
    const worktreePath = await createTempProjectDir();
    // The marker proves the command is running before we abort; `exec` keeps sleep as the killed process.
    const cmd = 'touch .command-started && exec sleep 10';
    await writeFrinkConfig(projectPath, { 'setup-worktree': [cmd, 'echo never'] });

    const controller = new AbortController();
    const startedAt = Date.now();
    const resultPromise = executeWorktreeSetup(worktreePath, projectPath, {
      signal: controller.signal,
    });
    try {
      await vi.waitFor(() => readFile(join(worktreePath, '.command-started')), { timeout: 3_000 });
    } finally {
      controller.abort();
    }
    const result = await resultPromise;

    expect(Date.now() - startedAt).toBeLessThan(5_000);
    expect(result.errors).toEqual([
      `Command failed (cancelled) — while running: ${cmd}`,
      'Cancelled before: echo never',
    ]);
    expect(result.output).not.toContain('$ echo never');
  });
});
