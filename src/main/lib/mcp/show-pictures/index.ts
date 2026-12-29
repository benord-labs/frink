import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { mkdtemp, open, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { nativeImage } from 'electron';
import { z } from 'zod';
import type { ChatArtifact } from '../../../../shared/types/chat-artifacts';
import { publishChatArtifact } from '../../chat-artifacts';
import { subChatArtifactsDir, writeArtifactFile } from '../../chat-artifacts/store';
import { pastedDirFor } from '../../claude/pasted-files';
import { detectImage } from '../../claude/pasted-files/image-signature';
import { createId } from '../../db/utils';
import { checkUpload } from '../browser-tools/act-tools';
import { type BrowserToolContext, CARD_NOT_SHOWN, checkFileRead } from '../browser-tools/runtime';
import { type McpToolResult, toolResult } from '../tool-result';
import { SHOW_PICTURES, showPicturesSchema } from './definition';

export { SHOW_PICTURES, SHOW_PICTURES_HINT } from './definition';

const MAX_FILE_BYTES = 60_000_000;
/** Within what the chat reads back; a bigger one is shown as a smaller copy. */
const MAX_SHOWN_BYTES = 7_000_000;
const SMALLER_EDGE_PX = '2400';
const IPHONE_PICTURE = new Set(['.heic', '.heif']);

const SHOW_WORDS = {
  use: 'show it',
  ask: 'put a copy in the project folder, or in Documents, Desktop or Downloads if this chat has no project',
};

const run = promisify(execFile);

/** A JPEG of `bytes`, by the tool every Mac has. Throws where the computer has none. */
async function convertToJpeg(bytes: Buffer): Promise<Buffer> {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'frink-picture-'));
  try {
    const [from, to] = [path.join(folder, 'from'), path.join(folder, 'to.jpg')];
    await writeFile(from, bytes);
    const size = ['--resampleHeightWidthMax', SMALLER_EDGE_PX];
    await run('/usr/bin/sips', ['-s', 'format', 'jpeg', ...size, from, '--out', to], {
      timeout: 30_000,
    });
    return await readFile(to);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

const DEFAULT_DEPS = {
  artifactsDir: (subChatId: string) => subChatArtifactsDir(subChatId),
  attachedDir: (subChatId: string) => pastedDirFor(subChatId),
  checkFileRead: (ctx: BrowserToolContext, file: string) =>
    checkFileRead(ctx, file, 'Show this picture in the chat'),
  toJpeg: convertToJpeg,
  publish: publishChatArtifact,
};
export type ShowPicturesDeps = typeof DEFAULT_DEPS;

type Shown = { bytes: Buffer; mime: 'image/png' | 'image/jpeg' };

// Without the last one, opening a pipe waits for somebody to write to it.
const READ_FLAGS = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;

/** The bytes at `file`, a real path that was allowed; null when it is no file, or too big. A link
 * put there or in place of a folder on the way since then is refused. */
async function readPicture(file: string): Promise<Buffer | null> {
  const handle = await open(file, READ_FLAGS);
  try {
    const [info, now] = [await handle.stat(), await stat(file)];
    if ((await realpath(file)) !== file || info.ino !== now.ino)
      throw new Error('it changed while it was being checked. Try again.');
    return info.isFile() && info.size <= MAX_FILE_BYTES ? await handle.readFile() : null;
  } finally {
    await handle.close();
  }
}

/** The picture as the chat and the phone can draw it; null when `bytes` are no picture. */
async function drawable(file: string, bytes: Buffer, deps: ShowPicturesDeps) {
  const mime = detectImage(bytes);
  if (!mime && !IPHONE_PICTURE.has(path.extname(file).toLowerCase())) return null;
  const isPlain = mime === 'image/png' || mime === 'image/jpeg';
  if (isPlain && bytes.length <= MAX_SHOWN_BYTES) return { bytes, mime } satisfies Shown;
  return { bytes: await deps.toJpeg(bytes), mime: 'image/jpeg' } satisfies Shown;
}

async function keep(subChatId: string, { bytes, mime }: Shown, caption: string | undefined) {
  const { width, height } = nativeImage.createFromBuffer(bytes).getSize();
  if (!width || !height) return null;
  const id = createId();
  const name = `${id}.shown.${mime === 'image/png' ? 'png' : 'jpg'}`;
  const view = await writeArtifactFile(subChatId, name, bytes, { width, height, mime });
  const words = caption ? { caption } : {};
  return {
    v: 1,
    id,
    createdAt: Date.now(),
    kind: 'picture',
    ...words,
    view,
  } satisfies ChatArtifact;
}

/** Shows one picture; what went wrong in words for the agent, or null once it is in the chat. */
async function showOne(
  file: string,
  caption: string | undefined,
  ctx: BrowserToolContext,
  deps: ShowPicturesDeps,
): Promise<string | null> {
  const name = path.basename(file);
  try {
    const bytes = await readPicture(file);
    if (!bytes) return `${name} is not a file, or is too big to show.`;
    const picture = await drawable(file, bytes, deps);
    const artifact = picture && (await keep(ctx.subChatId, picture, caption));
    if (!artifact) return `${name} is not a picture that can be shown. Link its path instead.`;
    return deps.publish(ctx.executionId, ctx.subChatId, artifact) ? null : CARD_NOT_SHOWN;
  } catch (error) {
    return `${name} could not be shown: ${error instanceof Error ? error.message : String(error)}`;
  }
}

/** Runs `show_pictures`: a copy of each file goes in the chat, for the owner's eyes only. */
export async function showPictures(
  args: Record<string, unknown>,
  ctx: BrowserToolContext | null,
  deps: ShowPicturesDeps = DEFAULT_DEPS,
): Promise<McpToolResult> {
  const parsed = showPicturesSchema.safeParse(args);
  if (!parsed.success)
    return toolResult(`Invalid arguments: ${z.prettifyError(parsed.error)}`, true);
  if (!ctx) return toolResult(`${SHOW_PICTURES} needs a live chat turn.`, true);
  const checked = await checkUpload(ctx, deps, parsed.data.paths, SHOW_WORDS);
  if ('refused' in checked) return toolResult(checked.refused, true);
  const problems: string[] = [];
  // One after the other, so they show in the order asked for.
  for (const file of checked.paths) {
    const problem = await showOne(file, parsed.data.caption, ctx, deps);
    if (problem) problems.push(problem);
  }
  const shown = checked.paths.length - problems.length;
  if (shown === 0) return toolResult(problems.join('\n'), true);
  const said = shown === 1 ? 'The user now sees the picture.' : `The user now sees ${shown} pictures.`;
  return toolResult([said, ...problems].join('\n'));
}
