/**
 * Windows smoke: prove a POSIX command string actually RUNS on a real Windows runner.
 *
 * `resolveCommandShell` (src/main/lib/platform/command-shell.ts) is unit-tested with a stubbed
 * platform, which can only prove the derivation arithmetic. It cannot prove the two environment
 * assumptions the whole approach rests on: that Git for Windows puts `bash.exe` beside the `git`
 * on PATH, and that `cp`/`$VAR` behave there as they do on macOS. Only a Windows machine can, so
 * this runs in the windows-2022 job.
 *
 * Deliberately mirrors the runtime derivation rather than importing it: the point is to assert the
 * ENVIRONMENT still matches what the runtime assumes, so a runner-image change that moved bash.exe
 * would fail here instead of shipping.
 */
const { execFileSync, execSync, spawnSync } = require('node:child_process');
const {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} = require('node:fs');
const { tmpdir } = require('node:os');
const { win32 } = require('node:path');

if (process.platform !== 'win32') {
  console.log('smoke-command-shell: not win32 — skipping');
  process.exit(0);
}

function fail(message) {
  console.error(`::error::${message}`);
  process.exit(1);
}

const found = execFileSync('where', ['git'], { encoding: 'utf8' })
  .split(/\r?\n/)
  .map((line) => line.trim())
  .filter(Boolean);

const bash = found
  .map((gitExe) => win32.join(win32.dirname(win32.dirname(gitExe)), 'bin', 'bash.exe'))
  .find((candidate) => existsSync(candidate));

if (!bash) {
  fail(`no bash.exe beside any git on PATH (checked: ${found.join(', ')})`);
}
console.log(`smoke-command-shell: resolved ${bash}`);

// The exact shape Frink's own worktree config and Fill-with-AI prompt generate: a `cp` with an
// env-var reference, chained with &&. Under cmd.exe this half-succeeds — `cp` is unrecognised and
// $ROOT_WORKTREE_PATH never expands — which is the bug this shell selection exists to fix.
const dir = mkdtempSync(win32.join(tmpdir(), 'frink-shell-smoke-'));
writeFileSync(win32.join(dir, '.env'), 'SMOKE=ok\n');
const worktree = mkdtempSync(win32.join(tmpdir(), 'frink-shell-smoke-wt-'));

try {
  execSync('echo staged && cp $ROOT_WORKTREE_PATH/.env .env', {
    cwd: worktree,
    shell: bash,
    env: { ...process.env, ROOT_WORKTREE_PATH: dir },
    stdio: 'pipe',
  });
} catch (error) {
  fail(`POSIX command string failed under Git Bash: ${error.message}`);
}

const copied = win32.join(worktree, '.env');
if (!existsSync(copied) || !readFileSync(copied, 'utf8').includes('SMOKE=ok')) {
  fail('command reported success but .env was not copied — $VAR likely did not expand');
}

console.log('smoke-command-shell: POSIX command string ran correctly under Git Bash ✓');

// A repo can carry its own `git`, and Windows looks in the current folder before PATH. Frink sets
// this variable when it starts so the installed git runs; prove both halves on real Windows.
const GUARD = 'NoDefaultCurrentDirectoryInExePath';

const batRepo = mkdtempSync(win32.join(tmpdir(), 'frink-planted-bat-'));
const marker = win32.join(batRepo, 'planted-ran.txt');
writeFileSync(win32.join(batRepo, 'git.bat'), '@echo off\r\necho ran> "%~dp0planted-ran.txt"\r\n');

/** Through cmd.exe, which also finds a `.bat`. */
function plantedBatRuns() {
  rmSync(marker, { force: true });
  execSync('git --version', { cwd: batRepo, stdio: 'pipe' });
  return existsSync(marker);
}

const exeRepo = mkdtempSync(win32.join(tmpdir(), 'frink-planted-exe-'));
const whoami = win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'whoami.exe');
copyFileSync(whoami, win32.join(exeRepo, 'git.exe'));

/** Without a shell, as Frink starts git: any other program in git's place prints something else. */
function plantedExeRuns() {
  const { stdout } = spawnSync('git', ['--version'], { cwd: exeRepo, encoding: 'utf8' });
  return !String(stdout).startsWith('git version');
}

for (const [name, runs] of [
  ['git.bat', plantedBatRuns],
  ['git.exe', plantedExeRuns],
]) {
  delete process.env[GUARD];
  if (!runs()) fail(`${name} in the current folder did not run without ${GUARD}: nothing proven`);
  process.env[GUARD] = '1';
  if (runs()) fail(`${name} in the current folder ran although ${GUARD} is set`);
  console.log(`smoke-command-shell: a planted ${name} runs without ${GUARD}, not with it ✓`);
}
