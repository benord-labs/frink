import { isUtf8 } from 'node:buffer';
import { execFile } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const PICTURES: ReadonlySet<string> = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);
/** What an iPhone saves. Helpers cannot open it, so they get a JPEG copy. */
const IPHONE_PICTURES: ReadonlySet<string> = new Set(['.heic', '.heif']);
const MAX_TEXT_BYTES = 100_000;
const MAX_PICTURE_BYTES = 20_000_000;

const run = promisify(execFile);
const cannotOpen = (name: string) =>
  `The helper cannot open ${name}. Pass a PNG, JPEG, WebP or GIF picture, or a text file.`;

const typeOf = (file: string) => path.extname(file).toLowerCase();

/** `copy`, now a JPEG of the picture, or null where the computer cannot make one. */
async function toJpeg(file: string, copy: string): Promise<string | null> {
  try {
    await run('/usr/bin/sips', ['-s', 'format', 'jpeg', file, '--out', copy], { timeout: 30_000 });
    return (await stat(copy)).size > 0 ? copy : null;
  } catch {
    return null;
  }
}

export type HelperFiles = {
  pictures: string[];
  texts: Array<{ name: string; text: string }>;
};

type HelperFile = { refused: string } | { picture: string } | { text: string };

async function readPicture(file: string, copy: string): Promise<HelperFile> {
  const isIphonePicture = IPHONE_PICTURES.has(typeOf(file));
  const picture = isIphonePicture ? await toJpeg(file, copy) : file;
  return picture ? { picture } : { refused: cannotOpen(path.basename(file)) };
}

async function readText(file: string): Promise<HelperFile> {
  const bytes = await readFile(file);
  if (!isUtf8(bytes)) return { refused: cannotOpen(path.basename(file)) };
  return { text: bytes.toString('utf8') };
}

async function readHelperFile(file: string, copy: string): Promise<HelperFile> {
  const info = await stat(file);
  if (!info.isFile()) return { refused: `${path.basename(file)} is not a file.` };
  const isPicture = PICTURES.has(typeOf(file)) || IPHONE_PICTURES.has(typeOf(file));
  if (info.size > (isPicture ? MAX_PICTURE_BYTES : MAX_TEXT_BYTES)) {
    return { refused: `${path.basename(file)} is too big for the helper. Pass a smaller copy.` };
  }
  return isPicture ? readPicture(file, copy) : readText(file);
}

/** What the helper is given of each file: a picture as it is, a text file as its text. Copies it
 * needs go in `folder`, which is the caller's to remove. */
export async function readHelperFiles(
  files: readonly string[],
  folder: string,
): Promise<{ refused: string } | HelperFiles> {
  const given: HelperFiles = { pictures: [], texts: [] };
  for (const [index, file] of files.entries()) {
    const read = await readHelperFile(file, path.join(folder, `${index + 1}.jpg`));
    if ('refused' in read) return read;
    if ('picture' in read) given.pictures.push(read.picture);
    else given.texts.push({ name: path.basename(file), text: read.text });
  }
  return given;
}
