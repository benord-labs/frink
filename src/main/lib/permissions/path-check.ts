import * as nodeFs from 'node:fs';
import * as nodePath from 'node:path';
import { z } from 'zod';

const MISSING = z.object({ code: z.literal('ENOENT') });
const UNDER_A_FILE = z.object({ code: z.literal('ENOTDIR') });

/**
 * Check whether a file path is within a project directory, by real path. A file that does not
 * exist yet is judged by the folder it would land in, and a dangling or unreadable link is outside.
 */
export function isPathWithinProject(filePath: string, projectPath: string): boolean {
  const resolvedPath = nodePath.resolve(projectPath, filePath);
  const resolvedProject = nodePath.resolve(projectPath);
  const opened = nodePath.isAbsolute(filePath) ? filePath : `${resolvedProject}/${filePath}`;
  if (isProcessRelative(opened)) return false;
  const realPath = resolveToRealPath(resolvedPath);
  const realProject = resolveToRealPath(resolvedProject);
  const project = resolveForContainment(realProject);
  // Some Windows drives have no real paths at all, so there both are compared as text.
  if (project === null) return isWithin(realPath, realProject);
  const file =
    resolveForContainment(realPath) ?? (isUnderFile(realPath) ? realPlaceOf(realPath) : null);
  return file !== null && isWithin(file, project);
}

/**
 * True when `folder` is or holds `inner`, for callers that treat "no" as safe: an inner path that
 * cannot be resolved, such as a dangling link, still counts as held by the folders it sits in.
 */
export function folderHolds(folder: string, inner: string): boolean {
  return isWithin(realPlaceOf(nodePath.resolve(inner)), realPlaceOf(nodePath.resolve(folder)));
}

/** The real path, or for an entry that cannot be resolved, its name in its folder's real path. */
export function realPlaceOf(absolutePath: string): string {
  const real = resolveForContainment(resolveToRealPath(absolutePath));
  const parent = nodePath.dirname(absolutePath);
  if (real !== null || parent === absolutePath) return real ?? absolutePath;
  return nodePath.join(realPlaceOf(parent), nodePath.basename(absolutePath));
}

function isWithin(file: string, folder: string): boolean {
  const normalizedFile = normalizeForPathCheck(file);
  const normalizedFolder = normalizeForPathCheck(folder);
  return (
    normalizedFile.startsWith(normalizedFolder + nodePath.sep) ||
    normalizedFile === normalizedFolder
  );
}

/** True when a parent of the path is a regular file, so nothing can be there. */
function isUnderFile(absolutePath: string): boolean {
  try {
    nodeFs.realpathSync.native(absolutePath);
    return false;
  } catch (error) {
    return UNDER_A_FILE.safeParse(error).success;
  }
}

// Each process sees its own entries here, so Frink's answer for one is not the agent's.
// Any letter case, as macOS's default disk opens /DEV/fd as /dev/fd.
const PROCESS_RELATIVE = /^\/(?:proc|dev\/fd)(?:\/|$)|^\/dev\/std(?:in|out|err)$/i;
// The most links a path may pass through, as the kernel's own limit.
const MAX_LINKS = 40;

/** Where a link points, or undefined for anything else, including a missing path. */
function linkTarget(file: string): string | undefined {
  try {
    const stat = nodeFs.lstatSync(file, { throwIfNoEntry: false });
    return stat?.isSymbolicLink() ? nodeFs.readlinkSync(file) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * True when an absolute path, or any link met on the way to it, enters /proc, /dev/fd or a
 * standard stream. Walked step by step, as realpath would follow those links in Frink itself.
 */
export function isProcessRelative(absolutePath: string): boolean {
  if (process.platform === 'win32') return false;
  const todo = absolutePath.split('/').reverse();
  let at = '/';
  let links = 0;
  for (let part = todo.pop(); part !== undefined; part = todo.pop()) {
    if (part === '' || part === '.') continue;
    const step = part === '..' ? nodePath.dirname(at) : nodePath.join(at, part);
    if (PROCESS_RELATIVE.test(step)) return true;
    const target = linkTarget(step);
    if (target === undefined) {
      at = step;
      continue;
    }
    if (++links > MAX_LINKS) return true;
    todo.push(...target.split('/').reverse());
    if (target.startsWith('/')) at = '/';
  }
  return false;
}

function realPathOrNull(absolutePath: string): string | null {
  try {
    if (!nodeFs.existsSync(absolutePath)) return null;
    return nodeFs.realpathSync.native(absolutePath);
  } catch {
    return null;
  }
}

/**
 * Strip POSIX shell-escaping from a path (`/a/Personal\ and\ learning/b` →
 * `/a/Personal and learning/b`). Drops a backslash that escapes a shell-special
 * char (space, `(`, `&`, …) while leaving `\<wordchar>` and `\/` intact. Never
 * applied on Windows, where `\` is the path separator.
 */
function unescapeShellPath(p: string): string {
  return p.replace(/\\(?=[^\w/])/g, '');
}

export function resolveToRealPath(absolutePath: string): string {
  const real = realPathOrNull(absolutePath);
  if (real !== null) return real;

  // Fallback: the literal path resolves to no real file. An agent will sometimes copy a
  // shell-escaped path (carried over from a prior `cd`/bash command) straight into a file
  // tool's `file_path`; the literal backslashes match nothing on disk, so an in-project
  // read would otherwise be misclassified as external. Retry once with shell-escaping
  // stripped. This can only turn a genuinely in-project (but shell-escaped) path from
  // "outside" to "inside" — realpath still resolves symlinks, so the boundary holds and a
  // path that truly points outside the project stays outside.
  if (process.platform !== 'win32' && absolutePath.includes('\\')) {
    const unescaped = unescapeShellPath(absolutePath);
    if (unescaped !== absolutePath) {
      const realUnescaped = realPathOrNull(unescaped);
      if (realUnescaped !== null) return realUnescaped;
    }
  }

  return absolutePath;
}

/** Realpath of the deepest existing ancestor plus the missing tail; null for an entry
 * that exists but will not resolve (a dangling link writes wherever it points). */
export function resolveForContainment(absolutePath: string): string | null {
  const tail: string[] = [];
  let current = nodePath.resolve(absolutePath);
  for (;;) {
    try {
      return nodePath.join(nodeFs.realpathSync.native(current), ...tail);
    } catch (error) {
      // Not a plain "missing" (unreadable, under a file, a dangling link): cannot vouch for it.
      if (!MISSING.safeParse(error).success || entryExists(current)) return null;
    }
    const parent = nodePath.dirname(current);
    if (parent === current) return nodePath.resolve(absolutePath);
    tail.unshift(nodePath.basename(current));
    current = parent;
  }
}

function entryExists(path: string): boolean {
  try {
    return nodeFs.lstatSync(path, { throwIfNoEntry: false }) !== undefined;
  } catch {
    return true;
  }
}

function normalizeForPathCheck(targetPath: string): string {
  const normalized = nodePath.normalize(targetPath);
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}
