import { realpathSync } from 'node:fs';
import { and, eq, isNull } from 'drizzle-orm';
import log from 'electron-log';
import simpleGit from 'simple-git';
import { listOpenTabs } from '../brief/gather';
import { quietTabs } from '../brief/loose-ends/scan';
import { getDatabase } from '../db';
import { type Chat, chats } from '../db/schema';
import {
  getDefaultBranch,
  hasUncommittedChanges,
  isFrinkManagedWorktree,
  listWorktrees,
} from '../git/worktree';
import { listLimitWaits } from '../limit-waits';
import { mobileCallers } from '../mobile/domain/context';
import { captureMainException } from '../sentry/init';
import { broadcastToRenderer } from '../socket/client';

const HOUR_MS = 3_600_000;

/** Temporary chats where nothing has happened for a day. Pinning one keeps it. */
function dueChats(): Chat[] {
  const db = getDatabase();
  const temporary = db
    .select()
    .from(chats)
    .where(and(eq(chats.isTemporary, true), isNull(chats.pinnedAt)))
    .all();
  if (temporary.length === 0) return [];
  const quiet = quietTabs(listOpenTabs(db), Date.now());
  // Also holds the chats that closing Frink cut off: startup records them before its other steps.
  for (const { chatId, resumeAt } of listLimitWaits()) if (resumeAt) quiet.delete(chatId);
  return temporary.filter(({ id }) => quiet.has(id));
}

/** Changes or commits that deleting this worktree and its branch would lose. */
async function holdsWork(path: string, branch: string): Promise<boolean> {
  const worktrees = await listWorktrees(path);
  const project = worktrees.find(({ isMain }) => isMain);
  // An agent can have made a worktree of its own inside this one, where git status ignores it.
  const inside = `${realpathSync(path)}/`;
  if (!project || worktrees.some((other) => other.path.startsWith(inside))) return true;
  if (await hasUncommittedChanges(path)) return true;
  const landed = ['--not', '--remotes', await getDefaultBranch(project.path), '--'];
  // A project can have no remote, or no local copy of its default branch.
  const args = ['rev-list', '--count', '--ignore-missing', 'HEAD', branch, ...landed];
  return (await simpleGit(path).raw(args)).trim() !== '0';
}

/** Deletes a chat that is still due, and its worktree only if Frink made it. */
async function deleteIfSafe({ id, worktreePath, branch }: Chat): Promise<void> {
  const ownsFolder = !!worktreePath && !!branch && (await isFrinkManagedWorktree(worktreePath));
  if (ownsFolder && (await holdsWork(worktreePath, branch))) return;
  // Reading git takes a while, and a message can have been sent since.
  if (!dueChats().some((chat) => chat.id === id)) return;
  await mobileCallers.chats.delete({ id, keepWorktree: !ownsFolder });
  broadcastToRenderer('chats:deleted', { chatId: id });
}

export async function deleteDueChats(): Promise<void> {
  for (const chat of dueChats()) {
    await deleteIfSafe(chat).catch((error) => {
      log.warn('[temporary-chats] could not delete a chat', { chatId: chat.id, error });
      captureMainException(error, { surface: 'temporary-chats' });
    });
  }
}

export function startTemporaryChats(): void {
  void deleteDueChats();
  setInterval(() => void deleteDueChats(), HOUR_MS).unref();
}
