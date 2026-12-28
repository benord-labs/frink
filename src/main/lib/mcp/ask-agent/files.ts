import { isUtf8 } from 'node:buffer';
import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { open, realpath, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { captureMainException } from '../../sentry/init';

const PICTURES: ReadonlySet<string> = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);
/** What an iPhone saves. Helpers cannot open it, so they get a JPEG copy. */
const IPHONE_PICTURES: ReadonlySet<string> = new Set(['.heic', '.heif']);
const MAX_TEXT_BYTES = 100_000;
const MAX_PICTURE_BYTES = 20_000_000;

const run = promisify(execFile);
const cannotOpen = (name: string) =>
  `The helper cannot open ${name}. Pass a PNG, JPEG, WebP or GIF picture, or a text file.`;

const typeOf = (file: string) => path.extname(file).toLowerCase();

export type HelperFiles = {
  pictures: string[];
  texts: Array<{ name: string; text: string }>;
};

type HelperFile = { refused: string } | { picture: string } | { text: string };

const isIphonePicture = (file: string) => IPHONE_PICTURES.has(typeOf(file));
const maxBytes = (file: string) =>
  PICTURES.has(typeOf(file)) || isIphonePicture(file) ? MAX_PICTURE_BYTES : MAX_TEXT_BYTES;
const tooBig = (name: string) => `${name} is too big for the helper. Pass a smaller copy.`;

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
    if (info.size > maxBytes(file)) return { refused: tooBig(name) };
    return { bytes: await handle.readFile() };
  } finally {
    await handle.close();
  }
}

/** Makes a JPEG of `photo` beside it; false where the computer cannot. */
async function toJpeg(photo: string, jpeg: string, signal: AbortSignal): Promise<boolean> {
  try {
    await run('/usr/bin/sips', ['-s', 'format', 'jpeg', photo, '--out', jpeg], {
      timeout: 30_000,
      signal,
    });
    return (await stat(jpeg)).size > 0;
  } catch {
    // Its own error names the photo's path, which stays on this computer.
    if (!signal.aborted) {
      const failed = new Error('An iPhone photo could not be converted');
      captureMainException(failed, { surface: 'ask-agent' });
    }
    return false;
  }
}

async function pictureCopy(
  file: string,
  bytes: Buffer,
  copy: string,
  signal: AbortSignal,
): Promise<HelperFile> {
  const picture = copy + typeOf(file);
  await writeFile(picture, bytes);
  if (!isIphonePicture(file)) return { picture };
  const jpeg = `${copy}.jpg`;
  if (!(await toJpeg(picture, jpeg, signal))) return { refused: cannotOpen(path.basename(file)) };
  const { size } = await stat(jpeg);
  return size > MAX_PICTURE_BYTES ? { refused: tooBig(path.basename(file)) } : { picture: jpeg };
}

async function readHelperFile(
  file: string,
  copy: string,
  signal: AbortSignal,
): Promise<HelperFile> {
  const read = await readAllowed(file);
  if ('refused' in read) return read;
  if (maxBytes(file) === MAX_PICTURE_BYTES) return pictureCopy(file, read.bytes, copy, signal);
  if (!isUtf8(read.bytes)) return { refused: cannotOpen(path.basename(file)) };
  return { text: read.bytes.toString('utf8') };
}

/** What the helper is given of each file: a copy of a picture, or a text file's text. Copies go in
 * `folder`, which is the caller's to remove. */
export async function readHelperFiles(
  files: readonly string[],
  folder: string,
  signal: AbortSignal,
): Promise<{ refused: string } | HelperFiles> {
  const given: HelperFiles = { pictures: [], texts: [] };
  for (const [index, file] of files.entries()) {
    const read = await readHelperFile(file, path.join(folder, String(index + 1)), signal);
    if ('refused' in read) return read;
    if ('picture' in read) given.pictures.push(read.picture);
    else given.texts.push({ name: path.basename(file), text: read.text });
  }
  return given;
}
