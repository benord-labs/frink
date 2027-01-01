import { beforeEach, expect, it } from 'vitest';
import { chats, projects, subChats } from '../db/schema';
import { freshDb, type TestDb } from '../db/test-utils/fresh-db';
import { linkableChats } from './open-tabs';

let db: TestDb;

beforeEach(() => {
  db = freshDb();
  db.insert(projects).values({ id: 'p', name: 'lamp-shop', path: '/w/lamp-shop' }).run();
});

function seed(chatId: string, tab: string, at: number, archivedAt: Date | null = null) {
  db.insert(chats)
    .values({
      id: chatId,
      name: `Chat ${chatId}`,
      projectId: 'p',
      provider: 'claude-code',
      archivedAt,
    })
    .onConflictDoNothing()
    .run();
  db.insert(subChats)
    .values({ id: tab, chatId, mode: 'agent', updatedAt: new Date(at) })
    .run();
}

it('lists each open chat once, by the tab used last, the newest first', () => {
  seed('a', 'a-1', 1_000);
  seed('a', 'a-2', 4_000);
  seed('b', 'b-1', 3_000);
  seed('old', 'old-1', 5_000, new Date());

  expect(linkableChats(db)).toEqual([
    { id: 'a-2', chatId: 'a', name: 'Chat a', project: 'lamp-shop' },
    { id: 'b-1', chatId: 'b', name: 'Chat b', project: 'lamp-shop' },
  ]);
});
