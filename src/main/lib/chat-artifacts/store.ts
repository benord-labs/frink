import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { app } from 'electron';
import type { ArtifactFile, ChatArtifact } from '../../../shared/types/chat-artifacts';
import { isValidSubChatIdForSessionPaths } from '../claude/session-plan-paths';

/** `<id>.<variant>.<ext>`: the id and variant are lowercase words, never path characters. */
const ARTIFACT_NAME_RE = /^[a-z0-9]{6,40}\.[a-z]{2,12}\.(jpg|png|webm)$/;

export function chatArtifactsRoot(): string {
  return path.join(app.getPath('userData'), 'chat-artifacts');
}

/** The folder of one sub-chat's artifacts; throws for an id that could escape the root. */
export function subChatArtifactsDir(subChatId: string, root = chatArtifactsRoot()): string {
  if (!isValidSubChatIdForSessionPaths(subChatId)) {
    throw new Error(`Invalid sub-chat id for chat artifacts: ${subChatId}`);
  }
  return path.join(root, subChatId);
}

/** True when `filePath` resolves to a file directly inside the sub-chat's artifact folder. */
export function isSubChatArtifactPath(
  filePath: string,
  subChatId: string,
  root = chatArtifactsRoot(),
): boolean {
  if (!isValidSubChatIdForSessionPaths(subChatId)) return false;
  const resolved = path.resolve(filePath);
  return (
    path.dirname(resolved) === path.resolve(root, subChatId) &&
    ARTIFACT_NAME_RE.test(path.basename(resolved))
  );
}

/** Every file an artifact points at, whatever its kind. */
export function chatArtifactFiles(artifact: ChatArtifact): ArtifactFile[] {
  switch (artifact.kind) {
    case 'screenshot':
      return [artifact.view, artifact.full];
    case 'proof':
      return [artifact.before, artifact.after];
    case 'contact-sheet':
      return artifact.cells.map((cell) => cell.view);
    case 'recording':
      return [artifact.file];
    case 'picture':
      return [artifact.view];
  }
}

/** Writes one artifact file under `<root>/<subChatId>/`; `name` is `<id>.<variant>.<ext>`. */
export async function writeArtifactFile(
  subChatId: string,
  name: string,
  bytes: Buffer,
  meta: Pick<ArtifactFile, 'width' | 'height' | 'mime'>,
  root = chatArtifactsRoot(),
): Promise<ArtifactFile> {
  if (!ARTIFACT_NAME_RE.test(name)) throw new Error(`Invalid chat artifact file name: ${name}`);
  const dir = subChatArtifactsDir(subChatId, root);
  await mkdir(dir, { recursive: true });
  const filePath = path.join(dir, name);
  await writeFile(filePath, bytes);
  return {
    path: filePath,
    width: meta.width,
    height: meta.height,
    bytes: bytes.length,
    mime: meta.mime,
  };
}

export type ArtifactFileWrite = {
  name: string;
  bytes: Buffer;
  meta: Pick<ArtifactFile, 'width' | 'height' | 'mime'>;
};

/** Writes the files of one artifact, all or none: when one write fails, the files the others
 * wrote are removed before the error is rethrown. */
export async function writeArtifactFiles<const T extends readonly ArtifactFileWrite[]>(
  subChatId: string,
  files: T,
  root = chatArtifactsRoot(),
): Promise<{ -readonly [K in keyof T]: ArtifactFile }> {
  const settled = await Promise.allSettled(
    files.map((file) => writeArtifactFile(subChatId, file.name, file.bytes, file.meta, root)),
  );
  const written = settled.flatMap((result) =>
    result.status === 'fulfilled' ? [result.value] : [],
  );
  const failed = settled.find((result) => result.status === 'rejected');
  if (failed) {
    await Promise.all(written.map((file) => rm(file.path, { force: true })));
    throw failed.reason;
  }
  // SAFETY: with no failure, every write fulfilled, in the order of `files`.
  return written as { -readonly [K in keyof T]: ArtifactFile };
}

/** Deletes the artifact folders of deleted sub-chats; ids that fail the path check are skipped. */
export async function removeSubChatArtifacts(
  subChatIds: readonly string[],
  root = chatArtifactsRoot(),
): Promise<void> {
  const dirs = subChatIds.filter(isValidSubChatIdForSessionPaths).map((id) => path.join(root, id));
  await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
}
