import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { mkdir, open, realpath, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { PASTED_FILE_MAX_BYTES } from '../../../../shared/pasted-file-limits';
import { captureMainException } from '../../sentry/init';

/** What an iPhone saves. Not every provider can open it, so a sub-agent gets a JPEG copy. */
const IPHONE_PICTURES: ReadonlySet<string> = new Set(['.heic', '.heif']);
const MAX_MB = PASTED_FILE_MAX_BYTES / (1024 * 1024);

const run = promisify(execFile);

type Copied = { refused: string } | { copy: string };

const tooBig = (name: string) =>
  `${name} is too big to hand over. Pass a copy of at most ${MAX_MB} MB.`;

/** The bytes at `file`, a real path that was allowed. A link put there since then is refused, so
 * nothing else is sent in its place. */
async function readAllowed(file: string): Promise<{ refused: string } | { bytes: Buffer }> {
  const name = path.basename(file);
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const [info, now] = [await handle.stat(), await stat(file)];
    if (!info.isFile()) return { refused: `${name} is not a file.` };
    if ((await realpath(file)) !== file || info.ino !== now.ino) {
      return { refused: `${name} changed while it was being checked. Try again.` };
    }
    if (info.size > PASTED_FILE_MAX_BYTES) return { refused: tooBig(name) };
    return { bytes: await handle.readFile() };
  } finally {
    await handle.close();
  }
}

/** Makes a JPEG of `photo` beside it; false where the computer cannot. */
async function toJpeg(photo: string, jpeg: string, signal?: AbortSignal): Promise<boolean> {
  try {
    await run('/usr/bin/sips', ['-s', 'format', 'jpeg', photo, '--out', jpeg], {
      timeout: 30_000,
      signal,
    });
    return (await stat(jpeg)).size > 0;
  } catch {
    // Its own error names the photo's path, which stays on this computer.
    if (!signal?.aborted) {
      const failed = new Error('An iPhone photo could not be converted');
      captureMainException(failed, { surface: 'ask-agent' });
    }
    return false;
  }
}

async function copyInto(folder: string, file: string, signal?: AbortSignal): Promise<Copied> {
  const read = await readAllowed(file);
  if ('refused' in read) return read;
  const { name, ext, base } = path.parse(file);
  await mkdir(folder);
  const copy = path.join(folder, base);
  await writeFile(copy, read.bytes);
  if (!IPHONE_PICTURES.has(ext.toLowerCase())) return { copy };
  const jpeg = path.join(folder, `${name}.jpg`);
  if (!(await toJpeg(copy, jpeg, signal))) {
    return { refused: `${base} could not be made into a JPEG. Pass a PNG or JPEG copy of it.` };
  }
  const { size } = await stat(jpeg);
  return size > PASTED_FILE_MAX_BYTES ? { refused: tooBig(base) } : { copy: jpeg };
}

/** Copies the files under their own names into `folder`, which is the caller's to remove. */
export async function copyFiles(
  files: readonly string[],
  folder: string,
  signal?: AbortSignal,
): Promise<{ refused: string } | { copies: string[] }> {
  const copies: string[] = [];
  for (const [index, file] of files.entries()) {
    const copied = await copyInto(path.join(folder, String(index + 1)), file, signal);
    if ('refused' in copied) return copied;
    copies.push(copied.copy);
  }
  return { copies };
}
