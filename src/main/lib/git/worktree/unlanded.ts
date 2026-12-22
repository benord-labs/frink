import { type ExecFileOptionsWithStringEncoding, execFile } from 'node:child_process';
import { lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { getGitEnv } from '../shell-env';

const run = promisify(execFile);
const LIMITS = { timeout: 20_000, maxBuffer: 64 * 1024 * 1024 };
/** More than this is a build output or an unignored install, not work someone left. */
const MAX_FILES = 2_000;
/** One changed file in `--raw -z` output: the new mode, the new blob, and the path. */
const RAW_CHANGE = /:\d{6} (\d{6}) [0-9a-f]+ ([0-9a-f]+) [A-Z]\0([^\0]+)\0/g;
const RAW = ['--raw', '-z', '--no-abbrev', '--no-renames'];
const GONE = 'gone';

type Change = { path: string; blob: string };
type Range = { from: string; base: string; commit?: string };
type Work = { changes: Change[]; touchedAt: number };

/** Work a branch or folder holds that its base does not. `state` changes whenever the work does. */
export type UnlandedWork = { files: number; touchedAt: number; state: string };

/** Read-only git: without optional locks it never gets in the way of an agent's own command. */
async function git(cwd: string, args: string[], input?: string): Promise<string> {
  const env = { ...(await getGitEnv()), GIT_OPTIONAL_LOCKS: '0' };
  const options: ExecFileOptionsWithStringEncoding = { cwd, env, encoding: 'utf8', ...LIMITS };
  const running = run('git', args, options);
  // Git can stop reading early; its exit code then says why.
  running.child.stdin?.on('error', () => undefined).end(input);
  return (await running).stdout;
}

/** Changed files, without links and submodules: neither holds work of its own. */
function parseChanges(raw: string): Change[] {
  return [...raw.matchAll(RAW_CHANGE)].flatMap(([, mode, blob, path]) => {
    if (mode === '120000' || mode === '160000') return [];
    return [{ path, blob: mode === '000000' ? GONE : blob }];
  });
}

/** Everything a folder changed since `from`, committed or not, with the blob each file would be. */
async function readFolder(folder: string, from: string): Promise<Work | null> {
  const tracked = parseChanges(
    await git(folder, ['diff', ...RAW, '--ignore-submodules', from, '--']),
  );
  const others = await git(folder, ['ls-files', '--others', '--exclude-standard', '-z']);
  // A trailing slash is another repository inside this one.
  const untracked = others.split('\0').filter((path) => path && !path.endsWith('/'));
  if (tracked.length + untracked.length > MAX_FILES) return null;

  const present = tracked.filter(({ blob }) => blob !== GONE).map(({ path }) => path);
  const files: string[] = [];
  let touchedAt = 0;
  for (const path of [...present, ...untracked]) {
    const stats = await lstat(join(folder, path));
    if (!stats.isFile()) continue;
    files.push(path);
    touchedAt = Math.max(touchedAt, stats.mtimeMs);
  }
  const input = files.map((path) => `${path}\n`).join('');
  const blobs = files.length
    ? (await git(folder, ['hash-object', '--stdin-paths'], input)).trim().split('\n')
    : [];
  const changes = files.map((path, index) => ({ path, blob: blobs[index] ?? '' }));
  const gone = tracked.filter(({ blob }) => blob === GONE);
  return { changes: [...changes, ...gone], touchedAt };
}

/** Whether the base has a commit named like the newest one here, made after the files were last
 * touched. Work often lands in a revised form, so its contents alone cannot say so. */
async function isLandedByName(
  folder: string,
  { from, base, commit }: Range,
  touchedAt: number,
): Promise<boolean> {
  const own = await git(folder, ['log', '--format=%s', `${from}..${commit ?? 'HEAD'}`, '--']);
  const [newest] = own.split('\n');
  if (!newest) return false;
  const landed = await git(folder, ['log', '--format=%ct %s', `${from}..${base}`, '--']);
  return landed.split('\n').some((line) => {
    const [, seconds, name] = /^(\d+) (.*?)(?: \(#\d+\))?$/.exec(line) ?? [];
    return name === newest && Number(seconds) * 1000 >= touchedAt;
  });
}

/** What `folder` (or one `commit` in it) changed that never reached `base`, or null when all of it
 * did. Compares contents, because a squash merge leaves none of the branch's commits behind. */
export async function findUnlandedWork(
  folder: string,
  base: string,
  commit?: string,
): Promise<UnlandedWork | null> {
  const from = (await git(folder, ['merge-base', base, commit ?? 'HEAD'])).trim();
  const work: Work | null = commit
    ? {
        changes: parseChanges(await git(folder, ['diff', ...RAW, from, commit, '--'])),
        touchedAt: 0,
      }
    : await readFolder(folder, from);
  if (!work || work.changes.length === 0) return null;

  const keyOf = ({ path, blob }: Change) => `${path} ${blob}`;
  const history = await git(folder, ['log', ...RAW, '--format=', `${from}..${base}`, '--']);
  const landed = new Set(parseChanges(history).map(keyOf));
  const left = work.changes.filter((change) => !landed.has(keyOf(change)));
  if (left.length === 0) return null;
  if (await isLandedByName(folder, { from, base, commit }, work.touchedAt)) return null;
  const state = work.changes.map(keyOf).sort().join('\n');
  return { files: left.length, touchedAt: work.touchedAt, state };
}
