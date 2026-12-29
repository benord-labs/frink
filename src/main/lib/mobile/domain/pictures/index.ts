/** The pictures of a conversation, for the phone. It gets a reference with each and hands it back to
 *  see one; a reference holds a file's name or a place in the transcript, never a path. */
import { lstat, readFile, realpath } from 'node:fs/promises';
import { basename, dirname, join, relative } from 'node:path';
import { app } from 'electron';
import { changeSummary } from '../../../../../shared/lib/chat-artifacts/change-summary';
import { cellLabel, orderCells } from '../../../../../shared/lib/chat-artifacts/contact-sheet';
import { pageCaption } from '../../../../../shared/lib/chat-artifacts/page-caption';
import { pictureCaption } from '../../../../../shared/lib/chat-artifacts/picture-caption';
import {
  type ArtifactFile,
  type ChatArtifact,
  chatArtifactLabel,
  isChatArtifactPart,
  pageHost,
} from '../../../../../shared/types/chat-artifacts';
import type { MobileMessagePart } from '../../../../../shared/types/remote/mobile';
import { chatArtifactsRoot, isSubChatArtifactPath } from '../../../chat-artifacts/store';
import { isSubChatPastedPath, pastedDirFor } from '../../../claude/pasted-files';
import { detectImage } from '../../../claude/pasted-files/image-signature';
import { getDatabase } from '../../../db';
import { readTranscriptMessage } from '../../../db/repos/sub-chat-messages';
import type { MessagePart } from '../../../socket/client';
import { extractImagePartsFromMessage } from '../../../socket/streaming/image-parts';
import { getLiveStreamSeed } from '../../../socket/streaming/live-stream';
import { drawnPicture, readDrawn } from './drawn';
import { pictureForPhone } from './for-phone';

type Attachment = Extract<MobileMessagePart, { type: 'attachment' }>;
type Place = { subChatId: string; messageId: string; index: number };

/** Where a conversation's pictures are kept. Tests change it; production keeps the defaults. */
export const pictureHost = {
  artifactsRoot: () => chatArtifactsRoot(),
  userData: () => app.getPath('userData'),
  message: (subChatId: string, messageId: string): { parts?: unknown } | null =>
    readTranscriptMessage(getDatabase(), subChatId, messageId),
  /** The same reply while it is still being written, and so not saved yet. */
  liveParts: (subChatId: string, messageId: string): unknown[] => {
    const { streams, terminals } = getLiveStreamSeed(subChatId);
    return [...streams, ...terminals]
      .filter(({ assistantMessageId }) => assistantMessageId === messageId)
      .flatMap(({ parts }) => parts ?? []);
  },
};

type Shown = { name: string; caption?: string; file: ArtifactFile };

const chip = (name: string, picture?: string, caption?: string): Attachment => ({
  type: 'attachment',
  kind: 'image',
  name,
  ...(picture && { picture }),
  ...(caption && { caption }),
});

/** What of an artifact is worth a look on a phone, with the desktop's words under it. Nothing of a
 * recording, which the desktop does not draw either. */
function shownFiles(artifact: ChatArtifact): Shown[] {
  const named = (what: string, url: string) => [what, pageHost(url)].filter(Boolean).join(' · ');
  switch (artifact.kind) {
    case 'proof': {
      const { page, before, after } = artifact;
      const change = `After · ${changeSummary(artifact)}`;
      return [
        { name: named('Before', page.url), caption: 'Before', file: before },
        { name: named('After', page.url), caption: change, file: after },
      ];
    }
    case 'contact-sheet':
      return orderCells(artifact.cells).map((cell) => {
        const caption = cellLabel(cell);
        return { name: named(caption, artifact.page.url), caption, file: cell.view };
      });
    case 'recording':
      return [];
    // Not a screenshot's `full`: a whole page shrunk to a phone cannot be read.
    case 'screenshot': {
      const { url } = artifact.page;
      // An address without a host may be a file's path.
      const caption = pageHost(url) ? pageCaption(url) : undefined;
      return [{ name: chatArtifactLabel(artifact), caption, file: artifact.view }];
    }
    case 'picture':
      return [
        {
          name: chatArtifactLabel(artifact),
          caption: pictureCaption(artifact),
          file: artifact.view,
        },
      ];
  }
}

function madePicture(file: ArtifactFile, subChatId: string): string | undefined {
  const own = isSubChatArtifactPath(file.path, subChatId, pictureHost.artifactsRoot());
  return own ? `made:${basename(file.path)}` : undefined;
}

/** The reference of a photo the owner sent, or undefined when another chat keeps the file. */
export function sentPicture(path: string, subChatId: string): string | undefined {
  const own = isSubChatPastedPath(path, subChatId, pictureHost.userData());
  return own ? `sent:${basename(path)}` : undefined;
}

/** What is read of a saved part; each field is checked where it is read. */
type SavedPart = { type?: unknown; data?: unknown; mimeType?: unknown };

/** A part that is one or more pictures, as the phone's attachments; null for any other part. */
export function projectPictures(part: SavedPart, at?: Place): Attachment[] | null {
  if (isChatArtifactPart(part))
    return shownFiles(part.data).map(({ name, caption, file }) =>
      chip(name, at && madePicture(file, at.subChatId), caption),
    );
  const drawn = drawnPicture(part);
  if (drawn)
    return [chip('Picture', at && `drawn:${encodeURIComponent(drawn.step)}:${at.messageId}`)];
  const isFile = part.type === 'file' && String(part.mimeType).startsWith('image/');
  if (part.type !== 'data-image' && !isFile) return null;
  return [chip('Image', at && `part:${at.index}:${at.messageId}`)];
}

/** Reads `path` only when neither it nor a folder on its way from `root` is a link. */
async function readInside(root: string, path: string): Promise<Buffer | null> {
  const folder = dirname(path);
  const [realRoot, realFolder, entry] = await Promise.all([
    realpath(root),
    realpath(folder),
    lstat(path),
  ]);
  if (realFolder !== join(realRoot, relative(root, folder)) || !entry.isFile()) return null;
  return readFile(path);
}

async function readMade(subChatId: string, name: string): Promise<Buffer | null> {
  const root = pictureHost.artifactsRoot();
  const path = join(root, subChatId, name);
  return isSubChatArtifactPath(path, subChatId, root) ? readInside(root, path) : null;
}

async function readSent(subChatId: string, name: string): Promise<Buffer | null> {
  const root = pictureHost.userData();
  const path = join(await pastedDirFor(subChatId, root), name);
  return isSubChatPastedPath(path, subChatId, root) ? readInside(root, path) : null;
}

function savedParts(subChatId: string, messageId: string): unknown[] {
  const parts = pictureHost.message(subChatId, messageId)?.parts;
  return Array.isArray(parts) ? parts : [];
}

/** `place` is `<step>:<message id>`. The path is the step's own, never what the phone sent. */
async function readStep(subChatId: string, place: string): Promise<Buffer | null> {
  const split = place.indexOf(':');
  const step = decodeURIComponent(place.slice(0, split));
  const messageId = place.slice(split + 1);
  const parts = [
    ...savedParts(subChatId, messageId),
    ...pictureHost.liveParts(subChatId, messageId),
  ];
  const drawn = parts.map(drawnPicture).find((picture) => picture?.step === step);
  return drawn ? readDrawn(drawn.path) : null;
}

/** `place` is `<index>:<message id>`. */
async function readPart(subChatId: string, place: string): Promise<Buffer | null> {
  const split = place.indexOf(':');
  // SAFETY: a stored part is JSON, and what is read of it is checked.
  const part = savedParts(subChatId, place.slice(split + 1))[Number(place.slice(0, split))] as
    | MessagePart
    | undefined;
  const [image] = extractImagePartsFromMessage(part && [part]);
  return image ? Buffer.from(image.base64Data, 'base64') : null;
}

const READERS = new Map([
  ['made', readMade],
  ['sent', readSent],
  ['part', readPart],
  ['drawn', readStep],
]);

/** The picture behind a reference as a data URL, or null. `reference` is whatever a phone sent, so
 *  it is looked up in this one conversation only, and only a real picture is answered. */
export async function readChatPicture(
  subChatId: string,
  reference: string,
): Promise<string | null> {
  const split = reference.indexOf(':');
  const read = READERS.get(reference.slice(0, split));
  if (!read) return null;
  // A file that is gone, or a name no file can have.
  const bytes = await read(subChatId, reference.slice(split + 1)).catch(() => null);
  const mime = bytes && detectImage(bytes);
  return bytes && mime ? pictureForPhone(bytes, mime) : null;
}
