import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  type ArtifactFileWrite,
  isSubChatArtifactPath,
  removeSubChatArtifacts,
  subChatArtifactsDir,
  writeArtifactFile,
  writeArtifactFiles,
} from './store';

let root: string;
const meta = { width: 4, height: 3, mime: 'image/jpeg' as const };

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'frink-chat-artifacts-'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('chat artifact store', () => {
  it('writes under the sub-chat folder and reports the size it wrote', async () => {
    const file = await writeArtifactFile(
      'subchat0001',
      'abc123.view.jpg',
      Buffer.from('xyz'),
      meta,
      root,
    );
    expect(file).toEqual({
      ...meta,
      path: path.join(root, 'subchat0001', 'abc123.view.jpg'),
      bytes: 3,
    });
    expect(readFileSync(file.path, 'utf8')).toBe('xyz');
  });

  it("writes an artifact's files all or none, leaving no file behind when one fails", async () => {
    const files: [ArtifactFileWrite, ArtifactFileWrite] = [
      { name: 'abc123.view.jpg', bytes: Buffer.from('v'), meta },
      { name: 'abc123.full.jpg', bytes: Buffer.from('f'), meta },
    ];
    const [view, full] = await writeArtifactFiles('subchat0001', files, root);
    expect([readFileSync(view.path, 'utf8'), readFileSync(full.path, 'utf8')]).toEqual(['v', 'f']);
    // A folder where the second file should go makes only that write fail.
    mkdirSync(path.join(root, 'subchat0002', 'abc123.full.jpg'), { recursive: true });
    await expect(writeArtifactFiles('subchat0002', files, root)).rejects.toThrow();
    expect(readdirSync(path.join(root, 'subchat0002'))).toEqual(['abc123.full.jpg']);
  });

  it('refuses sub-chat ids and file names that could leave the artifact root', async () => {
    expect(() => subChatArtifactsDir('../escape', root)).toThrow();
    await expect(
      writeArtifactFile('subchat0001', '../../evil.view.jpg', Buffer.from('x'), meta, root),
    ).rejects.toThrow();
    await expect(
      writeArtifactFile('subchat0001', 'abc123.view.exe', Buffer.from('x'), meta, root),
    ).rejects.toThrow();
  });

  it('accepts a path only when it names an artifact directly inside that sub-chat folder', () => {
    const own = path.join(root, 'subchat0001', 'abc123.view.jpg');
    expect(isSubChatArtifactPath(own, 'subchat0001', root)).toBe(true);
    expect(isSubChatArtifactPath(own, 'subchat0002', root)).toBe(false);
    const traversal = path.join(root, 'subchat0001', '..', 'subchat0002', 'abc123.view.jpg');
    expect(isSubChatArtifactPath(traversal, 'subchat0001', root)).toBe(false);
    expect(
      isSubChatArtifactPath(path.join(root, 'subchat0001', 'notes.txt'), 'subchat0001', root),
    ).toBe(false);
  });

  it('removes the folders of deleted sub-chats and skips unsafe ids', async () => {
    const kept = await writeArtifactFile(
      'subchat0002',
      'abc123.view.jpg',
      Buffer.from('x'),
      meta,
      root,
    );
    const gone = await writeArtifactFile(
      'subchat0001',
      'abc123.view.jpg',
      Buffer.from('x'),
      meta,
      root,
    );
    await removeSubChatArtifacts(['subchat0001', '..'], root);
    expect(existsSync(path.dirname(gone.path))).toBe(false);
    expect(existsSync(kept.path)).toBe(true);
    expect(existsSync(root)).toBe(true);
  });
});
