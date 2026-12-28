import { existsSync } from 'node:fs';
import { lstat, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { inArray } from 'drizzle-orm';
import log from 'electron-log';
import { isValidSubChatIdForSessionPaths } from '../claude/session-plan-paths';
import { getDatabase } from '../db';
import { isPlainDirectory } from '../fs-helpers';
import { subChats } from '../db/schema';
import { chatArtifactsRoot } from './store';

/** Total disk the artifacts may use before the oldest files go. */
const CHAT_ARTIFACTS_CAP_BYTES = 2 * 1024 ** 3;
/** Keeps each IN list well under SQLite's bound-parameter limit. */
const ID_CHUNK = 500;

type Db = ReturnType<typeof getDatabase>;
type StoredFile = { path: string; size: number; mtimeMs: number };

async function liveSubChatIds(db: Db, ids: string[]): Promise<Set<string>> {
  const live = new Set<string>();
  for (let i = 0; i < ids.length; i += ID_CHUNK) {
    const rows = await db
      .select({ id: subChats.id })
      .from(subChats)
      .where(inArray(subChats.id, ids.slice(i, i + ID_CHUNK)));
    for (const row of rows) live.add(row.id);
  }
  return live;
}

/** Plain files only: lstat never follows a symlink out of the root. */
async function listFiles(dir: string): Promise<StoredFile[]> {
  const files: StoredFile[] = [];
  for (const name of await readdir(dir).catch(() => [])) {
    const full = path.join(dir, name);
    const stat = await lstat(full).catch(() => null);
    if (stat?.isFile()) files.push({ path: full, size: stat.size, mtimeMs: stat.mtimeMs });
  }
  return files;
}

/** Copies of what the user sent go first: their message still holds the picture. */
const isSpare = (file: StoredFile) => path.basename(file.path).includes('.attached.');

/** Deletes the oldest files until the total fits under `capBytes`; returns how many went. */
async function enforceCap(files: StoredFile[], capBytes: number): Promise<number> {
  let total = files.reduce((sum, file) => sum + file.size, 0);
  let removed = 0;
  const order = (a: StoredFile, b: StoredFile) =>
    Number(isSpare(b)) - Number(isSpare(a)) || a.mtimeMs - b.mtimeMs;
  for (const file of [...files].sort(order)) {
    if (total <= capBytes) break;
    await rm(file.path, { force: true });
    total -= file.size;
    removed += 1;
  }
  return removed;
}

/**
 * Boot sweep: removes the folders of sub-chats that no longer exist, then enforces the disk cap.
 * Best-effort; logs and moves on so app boot stays resilient.
 */
export async function sweepChatArtifacts({
  db = getDatabase(),
  root = chatArtifactsRoot(),
  capBytes = CHAT_ARTIFACTS_CAP_BYTES,
}: { db?: Db; root?: string; capBytes?: number } = {}): Promise<{
  removedDirs: number;
  removedFiles: number;
}> {
  if (!existsSync(root)) return { removedDirs: 0, removedFiles: 0 };
  try {
    const entries = (await readdir(root)).filter(isValidSubChatIdForSessionPaths);
    const live = await liveSubChatIds(db, entries);
    let removedDirs = 0;
    const kept: StoredFile[] = [];
    for (const entry of entries) {
      const dir = path.join(root, entry);
      if (!(await isPlainDirectory(dir))) continue;
      if (live.has(entry)) {
        kept.push(...(await listFiles(dir)));
        continue;
      }
      await rm(dir, { recursive: true, force: true });
      removedDirs += 1;
    }
    return { removedDirs, removedFiles: await enforceCap(kept, capBytes) };
  } catch (err) {
    log.warn('[ChatArtifacts] sweep failed', err);
    return { removedDirs: 0, removedFiles: 0 };
  }
}
