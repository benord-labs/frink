import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as home from '../../bot/home/store';
import * as database from '../../db';
import { seedParent, seedSubAgent } from '../../db/repos/sub-agents/test-fixtures';
import { chats, claudeCodeCredentials, projects, subChatMessages, subChats } from '../../db/schema';
import { freshDb, type TestDb } from '../../db/test-utils/fresh-db';
import * as limitWaits from '../../limit-waits';
import type { BrowserToolContext } from '../browser-tools/runtime';
import { CHATS_LISTED } from './definition';
import { listChats } from './index';

let db: TestDb;
const ctx: BrowserToolContext = {
  executionId: 'e',
  chatId: 'own',
  subChatId: 'own-1',
  mode: 'agent',
};
const LOGIN = { provider: 'claude-code', accountId: 'login' } as const;
const CODEX = { provider: 'codex', accountId: 'codex' } as const;

function says(id: string, text: string) {
  const message = { id: `${id}-m`, role: 'assistant', parts: [{ type: 'text', text }] };
  db.insert(subChatMessages)
    .values({ subChatId: `${id}-1`, seq: 0, message: JSON.stringify(message) })
    .run();
}

async function listed(args: Record<string, unknown> = {}, over: Partial<BrowserToolContext> = {}) {
  const result = await listChats(args, { ...ctx, ...over });
  return { isError: !!result.isError, text: result.content.map((it) => ('text' in it ? it.text : '')).join('') };
}

beforeEach(() => {
  db = freshDb();
  vi.spyOn(database, 'getDatabase').mockReturnValue(db);
  vi.spyOn(limitWaits, 'listLimitWaits').mockReturnValue([]);
  for (const id of ['login', 'work'])
    db.insert(claudeCodeCredentials).values({ id, type: 'claude-code' }).run();
  db.insert(claudeCodeCredentials).values({ id: 'codex', type: 'codex' }).run();
  db.insert(projects).values({ id: 'shop', name: 'Lamp shop', path: '/shop' }).run();
  seedParent(db, 'own', LOGIN);
});
afterEach(() => vi.restoreAllMocks());

it('gives name, project, state and link, and nothing a chat says', async () => {
  seedParent(db, 'a', { ...LOGIN, name: 'Fix the basket', projectId: 'shop' });
  says('a', 'The secret word is pelican. Should I merge it?');
  const { text } = await listed();
  expect(text).toContain(
    '{"chats":[{"chat":"[Fix the basket](frink://chat/a-1)","project":"Lamp shop","now":"waits for the owner"}]}',
  );
  expect(text).not.toMatch(/pelican|merge/);
});

it('leaves out other logins and providers, archived chats, sub-agents and its own chat', async () => {
  seedParent(db, 'other-login', { ...LOGIN, accountId: 'work' });
  seedParent(db, 'other-tool', CODEX);
  seedParent(db, 'old', { ...LOGIN, archivedAt: new Date() });
  seedSubAgent(db, 'own', LOGIN);
  expect((await listed()).text).toContain('{"chats":[]}');
});

it('works the same for a chat on another provider', async () => {
  seedParent(db, 'codex-own', CODEX);
  seedParent(db, 'codex-other', CODEX);
  seedParent(db, 'claude', LOGIN);
  const { text } = await listed({}, { chatId: 'codex-own', subChatId: 'codex-own-1' });
  expect(text).toContain('chat/codex-other-1');
  expect(text).not.toContain('chat/claude-1');
});

it('lists nothing for a chat whose login was removed', async () => {
  seedParent(db, 'gone', { provider: 'claude-code', accountId: null });
  seedParent(db, 'gone-too', { provider: 'claude-code', accountId: null });
  const { isError, text } = await listed({}, { chatId: 'gone', subChatId: 'gone-1' });
  expect(isError).toBe(true);
  expect(text).not.toContain('frink://');
});

it('finds a chat by words of its name or project, and says how many it left out', async () => {
  seedParent(db, 'a', { ...LOGIN, name: 'Fix the basket', projectId: 'shop' });
  for (let i = 0; i <= CHATS_LISTED; i++) seedParent(db, `n${i}`, LOGIN);
  expect((await listed()).text).toContain('"notShown":2');
  const { text } = await listed({ search: 'LAMP basket' });
  expect(text).toContain('chat/a-1');
  expect(text).not.toContain('chat/n1-1');
});

it('changes nothing in Frink', async () => {
  seedParent(db, 'a', LOGIN);
  says('a', 'Should I merge it?');
  const all = () =>
    JSON.stringify([chats, subChats, subChatMessages].map((table) => db.select().from(table).all()));
  const before = all();
  await listed();
  expect(all()).toBe(before);
});

it('is refused in a Flow, in the bot’s own chat and outside a turn', async () => {
  seedParent(db, 'a', LOGIN);
  const flow = await listed({}, { isFlowDrivenTurn: true });
  vi.spyOn(home, 'isBotHome').mockReturnValue(true);
  const bot = await listed();
  for (const { isError, text } of [flow, bot]) {
    expect(isError).toBe(true);
    expect(text).not.toContain('frink://');
  }
  expect((await listChats({}, null)).isError).toBe(true);
});
