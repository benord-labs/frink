import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import log from 'electron-log';
import { subChatArtifactsDir } from '../../chat-artifacts/store';
import type { MessagePart } from '../client';

export type ExtractedImagePart = {
  base64Data: string;
  mediaType: string;
};

export const isImageMime = (mime: unknown): mime is string =>
  typeof mime === 'string' && mime.startsWith('image/');

/** The inline base64 image for one `file` part, or null — empty data is malformed, not an image. */
function fileImagePart(p: MessagePart): ExtractedImagePart | null {
  if (!isImageMime(p.mimeType)) return null;
  const mediaType = p.mimeType;
  if (typeof p.data === 'string' && p.data.length > 0) {
    return { base64Data: p.data, mediaType };
  }
  return null;
}

/** The already-resolved image for one `data-image` part, or null. Also used for a
 * persisted-transcript part of the same shape (e.g. task-executor/trailing-reply.ts). */
export function dataImagePart(p: MessagePart): ExtractedImagePart | null {
  if (!p.data || typeof p.data !== 'object') return null;
  const d = p.data as { base64Data?: string; mediaType?: string };
  return d.base64Data && isImageMime(d.mediaType)
    ? { base64Data: d.base64Data, mediaType: d.mediaType }
    : null;
}

/**
 * Extract image parts from userMessageParts (type 'file' or 'data-image')
 * so we can send them to the Claude SDK.
 */
export function extractImagePartsFromMessage(
  parts: MessagePart[] | undefined,
): ExtractedImagePart[] {
  if (!parts?.length) return [];
  const images: ExtractedImagePart[] = [];
  for (const p of parts) {
    if (p.type === 'file') {
      const filePart = fileImagePart(p);
      if (filePart) images.push(filePart);
    } else if (p.type === 'data-image') {
      const dataPart = dataImagePart(p);
      if (dataPart) images.push(dataPart);
    }
  }
  return images;
}

/**
 * Write image parts to temp files and return their absolute paths.
 * Used for Codex, which accepts image file paths in the prompt (agent reads via tool calling).
 * Caller should delete the returned paths when done (e.g. in finally).
 */
export function writeImagePartsToTempFiles(imageParts: ExtractedImagePart[]): string[] {
  if (imageParts.length === 0) return [];
  const dir = os.tmpdir();
  const paths: string[] = [];
  for (let i = 0; i < imageParts.length; i++) {
    const img = imageParts[i];
    const ext = img.mediaType === 'image/jpeg' || img.mediaType === 'image/jpg' ? '.jpg' : '.png';
    const name = `frink-upload-${Date.now()}-${i}-${crypto.randomUUID().slice(0, 8)}${ext}`;
    const filePath = path.join(dir, name);
    const buf = Buffer.from(img.base64Data, 'base64');
    fs.writeFileSync(filePath, buf);
    paths.push(filePath);
  }
  return paths;
}

const SAVED_TYPES = new Map([
  ['image/png', 'png'],
  ['image/jpeg', 'jpg'],
  ['image/jpg', 'jpg'],
  ['image/webp', 'webp'],
  ['image/gif', 'gif'],
]);

/** `attached`: a spare copy, as the message holds the picture too, so the disk sweep deletes it first.
 * `steered`: the only copy, as the steer's part holds just its path. */
type SavedAs = 'attached' | 'steered';

/** Named by its bytes, so a turn that is tried again finds the copy it already made. */
function savePicture(
  dir: string,
  { mediaType, base64Data }: ExtractedImagePart,
  savedAs: SavedAs,
): string | null {
  const extension = SAVED_TYPES.get(mediaType);
  if (!extension) return null;
  const bytes = Buffer.from(base64Data, 'base64');
  const id = crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 32);
  const file = path.join(dir, `${id}.${savedAs}.${extension}`);
  if (!fs.existsSync(file)) fs.writeFileSync(file, bytes);
  return file;
}

/** Saves a message's pictures in its chat's folder; the files it could save. */
export function savePictures(
  subChatId: string,
  imageParts: ExtractedImagePart[] = [],
  savedAs: SavedAs = 'attached',
  folderOf: (subChatId: string) => string = subChatArtifactsDir,
): string[] {
  if (imageParts.length === 0) return [];
  try {
    const dir = folderOf(subChatId);
    fs.mkdirSync(dir, { recursive: true });
    return imageParts.flatMap((part) => savePicture(dir, part, savedAs) ?? []);
  } catch (error) {
    log.warn('[Socket] could not save the pictures of a message', error);
    return [];
  }
}

/** `prompt`, and where this message's pictures are saved: Claude sees a picture sent inline, but
 * can only hand on or upload one that has a path. */
export function withSavedPictures(
  subChatId: string,
  prompt: string,
  imageParts?: ExtractedImagePart[],
  savedAs?: SavedAs,
  folderOf?: (subChatId: string) => string,
): string {
  const files = savePictures(subChatId, imageParts, savedAs, folderOf);
  if (files.length === 0) return prompt;
  const note = `The pictures in this message are also saved here, for tools that need a path:\n${files.join('\n')}`;
  return [prompt, note].filter((part) => part.trim()).join('\n\n');
}
