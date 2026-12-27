import { constants, open, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import type { AppCommands, AppDescription, FolderApp } from '../../../shared/types/apps';
import { listRealProjects } from '../db/repos/projects';
import { appCommandsSchema, appFields, appStorage, installedApps } from './installed';

const FILE_NAME = 'frink-app.json';
const MAX_BYTES = 64 * 1024;

const folderFileSchema = z.object({
  ...appFields,
  version: z.literal(1),
  run: appCommandsSchema,
});

/** What an app folder's own file says. The icon is an address on the running app, so it is not here. */
type PluginFolder = FolderApp & Pick<AppDescription, 'page' | 'mcp'>;

/** Reads a regular file only. A link could show another file's text, and a pipe would never end. */
async function readSmallFile(path: string): Promise<string> {
  const flags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
  const file = await open(path, flags);
  try {
    if (!(await file.stat()).isFile()) throw new Error('not a file');
    const buffer = Buffer.alloc(MAX_BYTES + 1);
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
    if (bytesRead > MAX_BYTES) throw new Error('too large');
    return buffer.toString('utf8', 0, bytesRead);
  } finally {
    await file.close();
  }
}

/** The app in a folder, or null when the folder has no file Frink can use. */
export async function readPluginFolder(path: string): Promise<PluginFolder | null> {
  try {
    const folder = await realpath(path);
    const text = await readSmallFile(join(folder, FILE_NAME));
    const { version: _version, run: commands, ...app } = folderFileSchema.parse(JSON.parse(text));
    return { ...app, folder, commands };
  } catch {
    return null;
  }
}

export function toFolderApp({ folder, id, name, description, commands }: PluginFolder): FolderApp {
  return { folder, id, name, description, commands };
}

export function sameCommands(a: AppCommands, b: AppCommands): boolean {
  return a.setup === b.setup && a.start === b.start;
}

/** Apps at the root of the owner's projects that are not added yet. */
export async function findFolderApps(): Promise<FolderApp[]> {
  if (process.platform === 'win32') return [];
  const projects = await listRealProjects(appStorage.getDatabase());
  const plugins = await Promise.all(projects.map(({ path }) => readPluginFolder(path)));
  const listed = new Set(installedApps().map(({ local }) => local?.folder));
  return plugins.flatMap((plugin) => {
    if (!plugin || listed.has(plugin.folder)) return [];
    listed.add(plugin.folder);
    return [toFolderApp(plugin)];
  });
}
