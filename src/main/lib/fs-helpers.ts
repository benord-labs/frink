/**
 * Shared filesystem helpers.
 *
 * Generic directory/file utilities used by agents, MCP, and other config modules.
 */

import { existsSync, mkdirSync } from 'node:fs';
import * as fs from 'node:fs/promises';

/**
 * Ensure a directory exists, creating it recursively if needed (sync).
 */
export function ensureDirExists(dirPath: string): void {
  if (!existsSync(dirPath)) {
    mkdirSync(dirPath, { recursive: true });
  }
}

/**
 * Ensure a directory exists, creating it recursively if needed (async).
 */
export async function ensureDirExistsAsync(dirPath: string): Promise<void> {
  try {
    await fs.access(dirPath);
  } catch {
    await fs.mkdir(dirPath, { recursive: true });
  }
}

/** The text at `file`, or null when nothing is there. A file that is there but unreadable throws. */
export async function readTextIfPresent(file: string): Promise<string | null> {
  try {
    return await fs.readFile(file, 'utf-8');
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null;
    throw error;
  }
}

/** True when `file` is a regular file this process may use with `mode` (`constants.R_OK`, `X_OK`…). */
export async function isFileWith(file: string, mode: number): Promise<boolean> {
  try {
    await fs.access(file, mode);
    return (await fs.stat(file)).isFile();
  } catch {
    return false;
  }
}

/** The bytes at `file`; null when it is no regular file, or too big. Throws at a link; with `isReal`,
 * for a path that was resolved before it was checked, also at one in place of a folder on the way. */
export async function readPlainFile(
  file: string,
  maxBytes: number,
  { isReal = false }: { isReal?: boolean } = {},
): Promise<Buffer | null> {
  // Without the last one, opening a pipe waits for somebody to write to it.
  const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = fs.constants;
  const handle = await fs.open(file, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  try {
    const info = await handle.stat();
    if (isReal && ((await fs.realpath(file)) !== file || info.ino !== (await fs.stat(file)).ino))
      throw new Error('it changed while it was being checked. Try again.');
    return info.isFile() && info.size <= maxBytes ? await handle.readFile() : null;
  } finally {
    await handle.close();
  }
}

/** A real directory, never a symlink to one: lstat, so callers that rm inside it cannot leave it. */
export async function isPlainDirectory(full: string): Promise<boolean> {
  try {
    const stat = await fs.lstat(full);
    return stat.isDirectory() && !stat.isSymbolicLink();
  } catch {
    return false;
  }
}
