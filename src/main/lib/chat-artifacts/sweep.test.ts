import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { chats, subChats } from '../db/schema';
import { freshDb, type TestDb } from '../db/test-utils/fresh-db';
import { sweepChatArtifacts } from './sweep';

let db: TestDb;
let root: string;

function writeFile(subChatId: string, name: string, bytes: number, ageSeconds = 0): string {
  const dir = path.join(root, subChatId);
  mkdirSync(dir, { recursive: true });
  const full = path.join(dir, name);
  writeFileSync(full, Buffer.alloc(bytes));
  const when = Date.now() / 1000 - ageSeconds;
  utimesSync(full, when, when);
  return full;
}

beforeEach(async () => {
  root = mkdtempSync(path.join(tmpdir(), 'frink-artifact-sweep-'));
  db = freshDb();
  await db.insert(chats).values({ id: 'chat-1', name: 'chat' });
  await db.insert(subChats).values({ id: 'livesubchat1', chatId: 'chat-1' });
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe('sweepChatArtifacts', () => {
  it('removes folders of sub-chats that no longer exist and leaves stray entries alone', async () => {
    const live = writeFile('livesubchat1', 'aaa111.view.jpg', 10);
    const orphan = writeFile('gonesubchat1', 'bbb222.view.jpg', 10);
    writeFileSync(path.join(root, '.DS_Store'), 'x');
    expect(await sweepChatArtifacts({ db, root })).toEqual({ removedDirs: 1, removedFiles: 0 });
    expect(existsSync(live)).toBe(true);
    expect(existsSync(path.dirname(orphan))).toBe(false);
    expect(existsSync(path.join(root, '.DS_Store'))).toBe(true);
  });

  it('deletes the oldest files first until the folder fits under the cap', async () => {
    const oldest = writeFile('livesubchat1', 'old111.full.jpg', 60, 300);
    const middle = writeFile('livesubchat1', 'mid222.full.jpg', 60, 200);
    const newest = writeFile('livesubchat1', 'new333.full.jpg', 60, 100);
    expect(await sweepChatArtifacts({ db, root, capBytes: 130 })).toEqual({
      removedDirs: 0,
      removedFiles: 1,
    });
    expect([existsSync(oldest), existsSync(middle), existsSync(newest)]).toEqual([
      false,
      true,
      true,
    ]);
  });

  it.each(['old111.full.jpg', 'old111.steered.jpg'])(
    'gives up copies of sent pictures before %s, which a chat shows',
    async (name) => {
      const shown = writeFile('livesubchat1', name, 60, 300);
      const sent = writeFile('livesubchat1', 'new222.attached.jpg', 60, 100);
      await sweepChatArtifacts({ db, root, capBytes: 70 });
      expect([existsSync(shown), existsSync(sent)]).toEqual([true, false]);
    },
  );

  it('does nothing when the artifact folder was never created', async () => {
    rmSync(root, { recursive: true, force: true });
    expect(await sweepChatArtifacts({ db, root })).toEqual({ removedDirs: 0, removedFiles: 0 });
  });
});
