/** A chat's agent-readable `pasted/` folder: large pastes and attached files, read by path. */
import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { app } from 'electron';
import { findMentionTokens } from '../../../../shared/lib/mentions/mention-grammar';
import { parseMention } from '../../../../shared/lib/mentions/parse-mention';
import {
  PASTED_FILE_MAX_BYTES,
  PASTED_FILE_TOO_LARGE,
} from '../../../../shared/pasted-file-limits';
import { isValidSubChatIdForSessionPaths } from '../session-plan-paths';

type StoredPastedFile = { filePath: string; filename: string; size: number };
type PastedTextKind = 'pasted' | 'terminal';

const MAX_NAME_BYTES = 200;
const UNREADABLE = "Frink couldn't open this file. Check it still exists and try again.";

/** Shortens the part before the extension, by whole characters, until the name fits in bytes. */
function fitName(name: string): string {
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 && name.length - dot <= 12 ? name.slice(dot) : '';
  let bytes = Buffer.byteLength(ext);
  const kept: string[] = [];
  for (const char of name.slice(0, name.length - ext.length)) {
    bytes += Buffer.byteLength(char);
    if (bytes > MAX_NAME_BYTES) break;
    kept.push(char);
  }
  return kept.join('') + ext;
}

/** A name safe on every OS and inside a `[...|...]` mention token. */
export function safeAttachmentName(name: string): string {
  const cleaned = name
    .normalize('NFC')
    .replace(/[/\\[\]|<>:"?*\0-\x1f]/g, '_')
    .replace(/^\.+/, '');
  return (
    fitName(cleaned)
      .replace(/[.\s]+$/, '')
      .trim() || 'attachment'
  );
}

/** Creates and returns the sub-chat's `pasted/` folder under the app's data folder; throws for an
 *  id unsafe in a path. */
export async function pastedDirFor(
  subChatId: string,
  userData = app.getPath('userData'),
): Promise<string> {
  if (!isValidSubChatIdForSessionPaths(subChatId)) throw new Error('Invalid subChatId');
  const dir = join(userData, 'claude-sessions', subChatId, 'pasted');
  await mkdir(dir, { recursive: true });
  return dir;
}

/** `<8 hex>-<name>`: a unique name that still reads as the original file. */
function attachedFileName(name: string): string {
  return `${randomUUID().slice(0, 8)}-${safeAttachmentName(name)}`;
}

export async function copyIntoPasted(
  input: { subChatId: string; sourcePath: string },
  userData?: string,
): Promise<StoredPastedFile> {
  if (!isAbsolute(input.sourcePath)) throw new Error('The file path must be absolute.');
  const source = await stat(input.sourcePath).catch(() => {
    throw new Error(UNREADABLE);
  });
  if (!source.isFile()) throw new Error("Folders can't be attached.");
  if (source.size > PASTED_FILE_MAX_BYTES) throw new Error(PASTED_FILE_TOO_LARGE);
  const filename = attachedFileName(basename(input.sourcePath));
  const filePath = join(await pastedDirFor(input.subChatId, userData), filename);
  await copyFile(input.sourcePath, filePath).catch(() => {
    throw new Error(UNREADABLE);
  });
  return { filePath, filename, size: source.size };
}

/** Copies `sourcePath` into `pasted/` as `filename` once; renamed into place, never partial. */
export async function placeInPasted(
  input: { subChatId: string; sourcePath: string; filename: string },
  userData?: string,
): Promise<string> {
  const filePath = join(await pastedDirFor(input.subChatId, userData), input.filename);
  if (
    await stat(filePath).then(
      () => true,
      () => false,
    )
  )
    return filePath;
  const partial = `${filePath}.${randomUUID().slice(0, 8)}.part`;
  try {
    await copyFile(input.sourcePath, partial);
    await rename(partial, filePath);
  } finally {
    await rm(partial, { force: true });
  }
  return filePath;
}

/** Inline code that holds `text` whole, even when it contains backticks. */
function codeSpan(text: string): string {
  const longestRun = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const fence = '`'.repeat(longestRun + 1);
  return longestRun > 0 ? `${fence} ${text} ${fence}` : `${fence}${text}${fence}`;
}

/** Tells the agent to read an attached file by path; the path sits in backticks so it cannot
 *  start a slash command and its spaces stay one path. */
export function attachedFileNote(path: string): string {
  const shown = path.replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  return `The user attached the file ${codeSpan(shown)}. Its contents are not in this message: read it with your file tools before responding.`;
}

/** Names the file here, never from the caller, so a paste can't take an attached file's shape. */
export async function writePastedText(
  input: { subChatId: string; text: string; kind?: PastedTextKind },
  userData?: string,
): Promise<StoredPastedFile> {
  const filename = `${input.kind ?? 'pasted'}_${Date.now()}.txt`;
  const filePath = join(await pastedDirFor(input.subChatId, userData), filename);
  await writeFile(filePath, input.text, 'utf-8');
  return { filePath, filename, size: Buffer.byteLength(input.text) };
}

/** The sub-chat whose `pasted/` folder holds `path`, or null when it is not in one. */
function pastedOwner(path: string, userData: string): string | null {
  const dir = dirname(path);
  const owner = basename(dirname(dir));
  const inPasted =
    basename(dir) === 'pasted' && dirname(dirname(dir)) === join(userData, 'claude-sessions');
  return inPasted && isValidSubChatIdForSessionPaths(owner) ? owner : null;
}

/** True when `filePath` resolves to a file directly inside the sub-chat's `pasted/` folder. */
export function isSubChatPastedPath(
  filePath: string,
  subChatId: string,
  userData = app.getPath('userData'),
): boolean {
  return pastedOwner(resolve(filePath), userData) === subChatId;
}

/** Copies the pastes `text` names from any other sub-chat's `pasted/` folder into `to`'s and points
 *  their mentions at the copies; a file that cannot be copied keeps its old path. */
export async function rehomePastedMentions(
  text: string,
  to: string,
  userData = app.getPath('userData'),
): Promise<string> {
  let out = text;
  for (const token of findMentionTokens(text)) {
    const mention = parseMention(token.id);
    if (mention?.type !== 'pasted') continue;
    const owner = pastedOwner(mention.path, userData);
    if (!owner || owner === to) continue;
    const copy = join(await pastedDirFor(to, userData), basename(mention.path));
    const copied = await copyFile(mention.path, copy).then(
      () => true,
      () => false,
    );
    if (copied) out = out.replaceAll(`|${mention.path}]`, `|${copy}]`);
  }
  return out;
}
