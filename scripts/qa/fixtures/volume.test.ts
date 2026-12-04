import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { chats, nodeRuns, subChatMessages, tasks } from '../../../src/main/lib/db/schema';
import { freshDb } from '../../../src/main/lib/db/test-utils/fresh-db';
import {
  FIXTURE_ACCOUNT_ID,
  FIXTURE_CLAUDE_SOURCE_MARKER,
  fixtureSourceUri,
  seedFixtures,
  verifyFixtures,
} from '.';
import {
  VOLUME_LONG_CHAT_ID,
  VOLUME_LONG_SUB_CHAT_ID,
  runVolumeCli,
  seedVolumeFixture,
  volumePaths,
} from './volume';

const HOME = mkdtempSync(join(tmpdir(), 'qa-volume-home-'));
writeFileSync(join(HOME, FIXTURE_CLAUDE_SOURCE_MARKER), '');
afterAll(() => rmSync(HOME, { recursive: true, force: true }));

describe('seedVolumeFixture', () => {
  it('adds terminal flow tasks of the requested size on top of a verified default seed', () => {
    const db = freshDb();
    seedFixtures(
      db,
      '/tmp/qa-volume-project',
      fixtureSourceUri(join(HOME, FIXTURE_CLAUDE_SOURCE_MARKER)),
    );
    expect(verifyFixtures(db).ok).toBe(true);

    seedVolumeFixture(db, '/tmp/qa-volume-project', {
      chats: 3,
      flows: 2,
      flowRuns: 12,
      nodeRunsPerRun: 2,
      taskResultBytes: 1_000,
      longTranscriptMessages: 6,
    });

    // A chat with no login fails every send, which would leave the streaming scenarios idle.
    const volumeChats = db
      .select()
      .from(chats)
      .all()
      .filter((c) => c.id.startsWith('qa-volume-'));
    expect(volumeChats).toHaveLength(4);
    expect(volumeChats.every((c) => c.accountId === FIXTURE_ACCOUNT_ID)).toBe(true);

    const volumeTasks = db
      .select()
      .from(tasks)
      .where(eq(tasks.source, 'flow'))
      .all()
      .filter((task) => task.id.startsWith('qa-volume-'));
    expect(volumeTasks).toHaveLength(12);
    expect(volumeTasks.map((task) => task.status).sort()).toEqual(
      [...Array(10).fill('done'), 'cancelled', 'failed'].sort(),
    );
    expect(JSON.stringify(volumeTasks[0]?.result).length).toBeGreaterThan(800);
    expect(
      db
        .select()
        .from(nodeRuns)
        .all()
        .filter((n) => n.id.startsWith('qa-volume-')),
    ).toHaveLength(24);
    expect(
      db
        .select()
        .from(subChatMessages)
        .where(eq(subChatMessages.subChatId, VOLUME_LONG_SUB_CHAT_ID))
        .all(),
    ).toHaveLength(6);
  });
});

describe('volumePaths', () => {
  // Reading a missing flag used to open the bun binary's own path, or an empty one, as the database.
  it('reads the two positional paths and refuses a missing or empty one', () => {
    expect(volumePaths(['/x/agents.db', '/p'])).toEqual({ db: '/x/agents.db', projectPath: '/p' });
    expect(() => volumePaths(['/x/agents.db'])).toThrow(/usage/);
    expect(() => volumePaths(['', '/p'])).toThrow(/usage/);
  });
});

describe('runVolumeCli', () => {
  // The bun-only entry point is one call into this; a swapped argument or a missing close would
  // seed the wrong project or leave the profile's database open for the app boot that follows.
  it('opens the first path, seeds the volume for the second, then closes', () => {
    const db = freshDb();
    seedFixtures(
      db,
      '/tmp/qa-volume-project',
      fixtureSourceUri(join(HOME, FIXTURE_CLAUDE_SOURCE_MARKER)),
    );
    const calls: string[] = [];
    class FakeDatabase {
      constructor(path: string) {
        calls.push(`open ${path}`);
      }
      exec(sql: string) {
        calls.push(sql);
      }
      transaction(fn: () => void) {
        return () => {
          calls.push('begin');
          fn();
        };
      }
      close() {
        calls.push('close');
      }
    }
    runVolumeCli(['/x/agents.db', '/repo/under-test'], FakeDatabase, () => db);
    expect(calls).toEqual(['open /x/agents.db', 'PRAGMA foreign_keys = ON', 'begin', 'close']);
    const long = db.select().from(chats).where(eq(chats.id, VOLUME_LONG_CHAT_ID)).get();
    expect(long?.worktreePath).toBe('/repo/under-test');
  });
});
