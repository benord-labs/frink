import { existsSync } from 'node:fs';
import { realpath } from 'node:fs/promises';
import { resolve } from 'node:path';
import log from 'electron-log';
import { getDatabase } from '../../db';
import { parseWorktreeHistory } from '../../db/repos/chats';
import { listChatIdsWithActiveFlowRun } from '../../db/repos/flow-runs';
import { listPrWatchRows, type PrWatchRow } from '../../db/repos/pr-watches';
import { listProjects } from '../../db/repos/projects';
import { parseSnapshot } from '../../git/github/pr-watch';
import { WatchStateSchema } from '../../git/github/pr-watch/evaluate';
import {
  getCurrentBranch,
  getDefaultBranch,
  listWorktrees,
  refExistsLocally,
} from '../../git/worktree';
import { findUnlandedWork, type UnlandedWork } from '../../git/worktree/unlanded';
import { subChatActivity } from '../../mobile/domain/chat';
import { withTimeout } from '../../platform/with-timeout';
import { listOpenTabs, type OpenTab } from '../gather';
import { hashText, readAgentWorktrees, saveAgentWorktrees } from '../store';

const DAY_MS = 86_400_000;
const CLOSED_FOR_MS = 14 * DAY_MS;
const AT_ONCE = 3;
const CHECK_MS = 60_000;

/** Work a quiet chat left behind. `state` changes with the work, so "Not needed" lapses with it. */
export type LooseEnd = {
  key: string;
  chatId: string;
  state: string;
  since: number;
  title: (age: string) => string;
  /** What was left, said to the chat that left it. */
  toChat: string;
};

/** The newest tab of each chat where nothing has happened for a day. */
export function quietTabs(tabs: OpenTab[], now: number): Map<string, OpenTab> {
  const active = new Set(
    tabs
      .filter((tab) => tab.at > now - DAY_MS || subChatActivity(tab.id) !== 'idle')
      .map((tab) => tab.chatId),
  );
  const quiet = new Map<string, OpenTab>();
  for (const tab of tabs) {
    if (!active.has(tab.chatId) && !quiet.has(tab.chatId)) quiet.set(tab.chatId, tab);
  }
  return quiet;
}

/** Runs the checks a few at a time; one that fails or hangs leaves its work unlisted. */
async function inTurn<T>(checks: Array<() => Promise<T | null>>): Promise<T[]> {
  const waiting = [...checks];
  const found: T[] = [];
  const worker = async () => {
    for (let check = waiting.shift(); check; check = waiting.shift()) {
      const result = await withTimeout(check(), CHECK_MS, 'git took too long').catch((error) => {
        log.warn('[brief] could not check for unfinished work', error);
        return null;
      });
      if (result) found.push(result);
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
  return found;
}

/** What never reached the branch the chat started from, nor the project's own default branch. */
async function unlanded(
  folder: string,
  { main, baseBranch }: { main: string; baseBranch: string | null },
  commit?: string,
): Promise<UnlandedWork | null> {
  let work: UnlandedWork | null = null;
  for (const branch of new Set([await getDefaultBranch(main), baseBranch])) {
    if (!branch) continue;
    const remote = `origin/${branch}`;
    const base = (await refExistsLocally(folder, remote)) ? remote : branch;
    if (base === branch && !(await refExistsLocally(folder, branch))) continue;
    work = await findUnlandedWork(folder, base, commit);
    if (!work) return null;
  }
  return work;
}

/** Whether a watched pull request may still be open: a watch can also end by going stale. */
function maybeOpen({ snapshot }: PrWatchRow): boolean {
  const phase = parseSnapshot(snapshot)?.phase;
  return phase !== 'merged' && phase !== 'closed';
}

/** Whether a merged pull request carried work last touched then. A watch that did not keep when the
 * merge was still knows its last push. */
function carried({ snapshot, state }: PrWatchRow, touchedAt: number): boolean {
  const pr = parseSnapshot(snapshot);
  if (pr?.phase !== 'merged') return false;
  const lastPush = WatchStateSchema.safeParse(JSON.parse(state)).data?.headSeenAt ?? 0;
  return (pr.endedAt ?? lastPush) >= touchedAt;
}

/** Whether a pull request from this folder may still be open, as far as Frink can tell offline. */
async function mayHaveOpenPr(tab: OpenTab, folder: string, own: PrWatchRow[]) {
  if (own.some(maybeOpen)) return true;
  if (!tab.prUrl || own.some(({ prUrl }) => prUrl === tab.prUrl)) return false;
  // A chat's link may only be one it mentioned: a branch that was never pushed has none.
  const branch = await getCurrentBranch(folder);
  return branch !== null && (await refExistsLocally(folder, `origin/${branch}`));
}

async function checkWorktree(
  path: string,
  tab: OpenTab,
  watches: PrWatchRow[],
): Promise<LooseEnd | null> {
  const own = watches.filter(({ chatId }) => chatId === tab.chatId);
  const folder = await realpath(path);
  const worktrees = await listWorktrees(folder);
  const main = worktrees.find(({ isMain }) => isMain)?.path;
  const isLinked = worktrees.some((tree) => !tree.isMain && resolve(tree.path) === folder);
  if (!main || !isLinked || (await mayHaveOpenPr(tab, folder, own))) return null;
  // Only the chat's own worktree was cut from the branch the chat names.
  const baseBranch = path === tab.worktreePath ? tab.baseBranch : null;
  const work = await unlanded(folder, { main, baseBranch });
  if (!work) return null;
  // Work untouched since a pull request of this chat merged is what that one carried.
  if (own.some((watch) => carried(watch, work.touchedAt))) return null;
  const since = Math.max(tab.at, work.touchedAt);
  if (since > Date.now() - DAY_MS) return null;
  const files = work.files === 1 ? '1 changed file' : `${work.files} changed files`;
  return {
    key: `unfinished:${path}`,
    chatId: tab.chatId,
    state: hashText(work.state),
    since,
    title: (age) => `${files}, untouched for ${age}`,
    toChat: `There is unfinished work in ${path} (${files}).`,
  };
}

async function checkClosedPr(watch: PrWatchRow, tab: OpenTab): Promise<LooseEnd | null> {
  const snapshot = parseSnapshot(watch.snapshot);
  if (snapshot?.phase !== 'closed' || !snapshot.endedAt) return null;
  const head = WatchStateSchema.safeParse(JSON.parse(watch.state)).data?.headSha;
  const main = tab.projectPath;
  // Its work can land by another route. A commit this computer lacks cannot say so.
  if (main && head && (await refExistsLocally(main, head))) {
    if (!(await unlanded(main, { main, baseBranch: tab.baseBranch }, head))) return null;
  }
  return {
    key: `unfinished:${watch.prUrl}`,
    chatId: tab.chatId,
    state: String(snapshot.endedAt),
    since: snapshot.endedAt,
    title: (age) => `Pull request #${snapshot.number} was closed ${age} ago without merging`,
    toChat: `Pull request #${snapshot.number} was closed without merging.`,
  };
}

/** Every worktree that belongs to a chat, with the tabs of the chats that use it. */
function ownedWorktrees(tabs: OpenTab[], projectFolders: Set<string>): Map<string, OpenTab[]> {
  const known = readAgentWorktrees();
  const agentMade = Object.entries(known).filter(([path]) => existsSync(path));
  if (agentMade.length < Object.keys(known).length)
    saveAgentWorktrees(Object.fromEntries(agentMade));
  const owned = new Map<string, OpenTab[]>();
  for (const tab of tabs) {
    const paths = new Set([
      tab.worktreePath,
      ...Object.values(parseWorktreeHistory(tab.worktreeHistory)),
      ...agentMade.filter(([, chatId]) => chatId === tab.chatId).map(([path]) => path),
    ]);
    for (const path of paths) {
      if (!path || projectFolders.has(path) || !existsSync(path)) continue;
      owned.set(path, [...(owned.get(path) ?? []), tab]);
    }
  }
  return owned;
}

/** Finds work that quiet chats built and never landed, newest first. */
export async function scanLooseEnds(): Promise<LooseEnd[]> {
  const db = getDatabase();
  const now = Date.now();
  const flowChats = new Set(await listChatIdsWithActiveFlowRun(db));
  const tabs = listOpenTabs(db);
  const quiet = quietTabs(tabs, now);
  for (const chatId of flowChats) quiet.delete(chatId);
  const watches = listPrWatchRows(db);

  const closed = await inTurn(
    watches.flatMap((watch) => {
      const tab = quiet.get(watch.chatId);
      const endedAt = parseSnapshot(watch.snapshot)?.endedAt ?? 0;
      return tab && endedAt > now - CLOSED_FOR_MS ? [() => checkClosedPr(watch, tab)] : [];
    }),
  );
  const reported = new Set(closed.map(({ chatId }) => chatId));
  const projects = new Set((await listProjects(db)).map(({ path }) => path));
  const folders = await inTurn(
    [...ownedWorktrees(tabs, projects)].flatMap(([path, [newest, ...others]]) => {
      const busy = [newest, ...others].some((tab) => !tab || !quiet.has(tab.chatId));
      if (!newest || busy || reported.has(newest.chatId)) return [];
      return [() => checkWorktree(path, newest, watches)];
    }),
  );
  return [...closed, ...folders].sort((a, b) => b.since - a.since);
}
