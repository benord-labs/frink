import fs from 'node:fs';
import path from 'node:path';

type PathApi = Pick<typeof path, 'isAbsolute' | 'join' | 'normalize' | 'relative' | 'sep'>;

export type SourcePathOptions = {
  pathApi?: PathApi;
  isFile?: (absolutePath: string) => boolean;
};

const WINDOWS_DRIVE = /^\/?([A-Za-z]:[\\/].*)$/;

function isFileOnDisk(absolutePath: string): boolean {
  try {
    return fs.statSync(absolutePath).isFile();
  } catch {
    return false;
  }
}

function decoded(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/** Bundler and dev-server spellings of a source file, reduced to a plain path. */
function stripSourcePrefix(raw: string): string {
  let file = raw.trim();
  if (file.startsWith('webpack-internal:///')) {
    file = file.slice('webpack-internal:///'.length).replace(/^(?:\([^)]*\)\/)+/, '');
  } else if (file.startsWith('webpack://')) {
    file = file.slice('webpack://'.length).replace(/^[^/]*\//, '');
  } else if (/^(?:https?|file):\/\//i.test(file)) {
    try {
      file = decoded(new URL(file).pathname);
    } catch {
      return '';
    }
  }
  file = file.replace(/[?#].*$/, '');
  if (file.startsWith('/@fs/')) file = file.slice('/@fs'.length);
  const drive = WINDOWS_DRIVE.exec(file);
  return drive?.[1] ?? file;
}

function inside(api: PathApi, root: string, candidate: string): string | null {
  const relative = api.relative(root, candidate);
  if (!relative || relative.startsWith('..') || api.isAbsolute(relative)) return null;
  return relative;
}

/**
 * The project-relative path (forward slashes) of a source file a page names, or null when it is
 * not an existing file inside the project. Absolute paths are tried first, then project-relative.
 */
export function projectSourcePath(
  raw: string,
  projectPath: string,
  { pathApi = path, isFile = isFileOnDisk }: SourcePathOptions = {},
): string | null {
  if (raw.length > 1000 || raw.includes('\0')) return null;
  const file = stripSourcePrefix(raw);
  if (!file) return null;
  const root = pathApi.normalize(projectPath);
  const candidates = pathApi.isAbsolute(file)
    ? [pathApi.normalize(file), pathApi.join(root, file)]
    : [pathApi.join(root, file)];
  for (const candidate of candidates) {
    const relative = inside(pathApi, root, candidate);
    if (relative && isFile(candidate)) return relative.split(pathApi.sep).join('/');
  }
  return null;
}
