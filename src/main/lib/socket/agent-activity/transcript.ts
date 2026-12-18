/** Reads one agent's transcript, which the CLI writes for it under the chat's own config dir:
 * `projects/<cwd>/<session>/subagents/[workflows/<run>/]agent-<id>.jsonl`. */

import { constants } from 'node:fs';
import { lstat, open, readdir, realpath } from 'node:fs/promises';
import { join, sep } from 'node:path';
import type {
  AgentTranscript,
  AgentTranscriptMessage,
} from '../../../../shared/types/wake-hold/agent-transcript';
import { claudeSessionConfigDir } from '../../claude/session-plan-paths';
import {
  createTranscriptState,
  foldTranscriptLine,
  type TranscriptState,
  transcriptSnapshot,
} from './transcript-parts';

/** The CLI's id alphabet; anything else could step out of the folder it names. */
const SAFE_ID = /^[A-Za-z0-9_-]+$/;
/** Agents whose views are open; the least recently read is dropped past this. */
const MAX_OPEN = 8;
/** Each read's size, so a long agent's first poll never holds its whole file in memory. */
const CHUNK_BYTES = 1024 * 1024;

/** Where each agent's transcript was found, so a poll searches once. */
const found = new Map<string, string>();

/** How far each open agent's file has been read, what it has built so far, and the snapshot of it
 * the polls share until a new line arrives. */
type Cursor = {
  path: string;
  offset: number;
  state: TranscriptState;
  snapshot?: AgentTranscriptMessage[];
};
const cursors = new Map<string, Cursor>();
/** One read per agent at a time: a poll that arrives mid-read shares it, so no line folds twice. */
const reading = new Map<string, Promise<Cursor>>();

export async function readAgentTranscript(
  subChatId: string,
  agentId: string,
  configDir = claudeSessionConfigDir(subChatId),
): Promise<AgentTranscript> {
  if (!configDir || !SAFE_ID.test(agentId)) return { ok: false, reason: 'not-found' };
  const key = `${subChatId}:${agentId}`;
  const path = found.get(key) ?? (await locate(configDir, `agent-${agentId}.jsonl`));
  if (!path || !(await isInside(configDir, path))) return { ok: false, reason: 'not-found' };
  found.set(key, path);
  try {
    const cursor = await sharedRead(key, path);
    cursor.snapshot ??= transcriptSnapshot(cursor.state);
    return { ok: true, messages: cursor.snapshot };
  } catch {
    found.delete(key);
    cursors.delete(key);
    return { ok: false, reason: 'unreadable' };
  }
}

/** Real directories only: a symlink anywhere on the way could point outside the chat's folder. */
async function dirs(path: string): Promise<string[]> {
  const entries = await readdir(path, { withFileTypes: true }).catch(() => []);
  return entries.filter((entry) => entry.isDirectory()).map((entry) => join(path, entry.name));
}

/** The file resolves inside the chat's config dir, however its folders are linked. */
async function isInside(configDir: string, path: string): Promise<boolean> {
  const [root, file] = await Promise.all([realpath(configDir), realpath(path)]).catch(() => []);
  return Boolean(root && file?.startsWith(root + sep));
}

async function isFile(path: string): Promise<boolean> {
  const stat = await lstat(path).catch(() => null);
  return Boolean(stat?.isFile());
}

async function locate(configDir: string, file: string): Promise<string | null> {
  for (const project of await dirs(join(configDir, 'projects'))) {
    for (const session of await dirs(project)) {
      const subagents = join(session, 'subagents');
      if (await isFile(join(subagents, file))) return join(subagents, file);
      for (const run of await dirs(join(subagents, 'workflows'))) {
        if (await isFile(join(run, file))) return join(run, file);
      }
    }
  }
  return null;
}

function sharedRead(key: string, path: string): Promise<Cursor> {
  const pending = reading.get(key) ?? readOn(key, path).finally(() => reading.delete(key));
  reading.set(key, pending);
  return pending;
}

/** Folds only the complete lines written since the last read, a chunk at a time; a half-written
 * last line waits for the next. */
async function readOn(key: string, path: string): Promise<Cursor> {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const { size } = await handle.stat();
    const cursor = cursorFor(key, path, size);
    // A line longer than a chunk is kept in pieces until its newline, then joined once.
    let pending: Buffer[] = [];
    let position = cursor.offset;
    while (position < size) {
      const buffer = Buffer.alloc(Math.min(CHUNK_BYTES, size - position));
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, position);
      if (bytesRead === 0) break;
      position += bytesRead;
      const chunk = buffer.subarray(0, bytesRead);
      const end = chunk.lastIndexOf(0x0a);
      if (end === -1) {
        pending.push(chunk);
        continue;
      }
      const text = Buffer.concat([...pending, chunk.subarray(0, end)]).toString('utf8');
      for (const line of text.split('\n')) foldTranscriptLine(cursor.state, line);
      pending = [chunk.subarray(end + 1)];
      cursor.offset = position - pending[0].length;
      cursor.snapshot = undefined;
    }
    return cursor;
  } finally {
    await handle.close();
  }
}

/** This agent's cursor, now the most recently read. A file that shrank was rewritten, so it is read
 * again from the start. */
function cursorFor(key: string, path: string, size: number): Cursor {
  const known = cursors.get(key);
  const cursor =
    known && known.path === path && size >= known.offset
      ? known
      : { path, offset: 0, state: createTranscriptState() };
  cursors.delete(key);
  cursors.set(key, cursor);
  if (cursors.size > MAX_OPEN) cursors.delete(cursors.keys().next().value ?? key);
  return cursor;
}

export function __resetAgentTranscriptsForTest(): void {
  for (const cache of [found, cursors, reading]) cache.clear();
}
