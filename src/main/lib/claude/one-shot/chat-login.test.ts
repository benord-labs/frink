import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as credentials from '../../credentials';
import * as database from '../../db';
import { chats, claudeCodeCredentials } from '../../db/schema';
import { freshDb } from '../../db/test-utils/fresh-db';
import { claudeLoginFor } from './chat-login';

const login = (token: string) => ({
  token,
  label: null,
  isApiKey: false,
  type: 'claude-code' as const,
});

beforeEach(() => {
  const db = freshDb();
  vi.spyOn(database, 'getDatabase').mockReturnValue(db);
  db.insert(claudeCodeCredentials)
    .values([
      { id: 'work', type: 'claude-code' },
      { id: 'codex', type: 'codex' },
    ])
    .run();
  db.insert(chats)
    .values([
      { id: 'claude-chat', accountId: 'work', provider: 'claude-code' },
      { id: 'codex-chat', accountId: 'codex', provider: 'codex' },
    ])
    .run();
  vi.spyOn(credentials, 'getClaudeCodeTokenById').mockImplementation(async (id) => login(id));
  vi.spyOn(credentials, 'getDefaultCredentialForType').mockImplementation(async (type) =>
    login(`default ${type}`),
  );
});
afterEach(() => vi.restoreAllMocks());

it('uses a Claude chat’s own login, and the default Claude login for any other chat', async () => {
  expect((await claudeLoginFor(['claude-chat'])).token).toBe('work');
  expect((await claudeLoginFor(['codex-chat'])).token).toBe('default claude-code');
});
