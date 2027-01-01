import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MAX_CHAT_LINKS } from '../../../../../shared/lib/chat-links';
import * as database from '../../../db';
import { seedParent } from '../../../db/repos/sub-agents/test-fixtures';
import { freshDb } from '../../../db/test-utils/fresh-db';
import * as limitWaits from '../../../limit-waits';
import { briefRouter } from '.';

const caller = briefRouter.createCaller({ getWindow: () => null });

beforeEach(() => {
  const db = freshDb();
  vi.spyOn(database, 'getDatabase').mockReturnValue(db);
  vi.spyOn(limitWaits, 'listLimitWaits').mockReturnValue([]);
  seedParent(db, 'a');
});
afterEach(() => vi.restoreAllMocks());

it('looks up the chats a reply links to, and leaves out one that is gone', async () => {
  const peeks = await caller.peek({ ids: ['a-1', 'gone'] });
  expect(peeks).toMatchObject([{ id: 'a-1', chat: 'Chat a', row: null }]);
});

it('looks up no more chats at once than a reply may link to', async () => {
  const ids = Array.from({ length: MAX_CHAT_LINKS + 1 }, (_, at) => `tab-${at}`);
  await expect(caller.peek({ ids })).rejects.toThrow();
});
