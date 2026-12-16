import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as database from '../../../db';
import { appendUserMessage } from '../../../db/repos/sub-chats';
import * as schema from '../../../db/schema';
import { freshDb, type TestDb } from '../../../db/test-utils/fresh-db';
import { historyForSend } from './stored-history';

let db: TestDb;

const text = (id: string, role: 'user' | 'assistant', value: string) => ({
  id,
  role,
  parts: [{ type: 'text', text: value }],
});

beforeEach(async () => {
  db = freshDb();
  vi.spyOn(database, 'getDatabase').mockReturnValue(db);
  await db.insert(schema.chats).values({ id: 'c1' });
  await db.insert(schema.subChats).values({ id: 's1', chatId: 'c1' });
  for (const message of [
    text('u1', 'user', 'Plan the auth refactor'),
    text('a1', 'assistant', 'Here is the plan'),
    text('u2', 'user', 'Now build it'),
  ]) {
    await appendUserMessage(db, 's1', message);
  }
});

describe('historyForSend', () => {
  it('replays the stored transcript before the message being sent', () => {
    expect(historyForSend({ subChatId: 's1', userMessage: { id: 'u2' } })).toEqual([
      { role: 'user', content: 'Plan the auth refactor', personAuthored: true },
      { role: 'assistant', content: 'Here is the plan' },
    ]);
  });

  it('replays the whole transcript when the message being sent never saved', () => {
    expect(historyForSend({ subChatId: 's1', userMessage: { id: 'lost' } })).toHaveLength(3);
  });

  it("keeps the renderer's own history, and sends none for a turn the CLI started itself", () => {
    const history = [{ role: 'user' as const, content: 'from the window' }];

    expect(historyForSend({ subChatId: 's1', userMessage: { id: 'u2' }, history })).toBe(history);
    expect(
      historyForSend({ subChatId: 's1', userMessage: { id: 'u2' }, selfStarted: true }),
    ).toBeUndefined();
  });
});
