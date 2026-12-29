import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as database from '../../../db';
import { setPreference } from '../../../db/repos/composer-settings';
import { chats } from '../../../db/schema';
import { BOT_HOME_KEY } from '../../../db/schema/bot-jobs';
import { freshDb, type TestDb } from '../../../db/test-utils/fresh-db';
import { seedParent, seedSubAgent } from '../../../db/repos/sub-agents/test-fixtures';
import * as client from '../../../socket/client';
import { emitLiveChatEvent } from '../../../socket/streaming/live-stream/events';
import { createPendingPermissionRequestBroker } from '../../../socket/streaming/pending-permission/request';
import {
  isSubAgent,
  listSubAgents,
  subAgentChanged,
  subAgentOf,
  watchSubAgentAsks,
} from '../../../sub-agents';
import { subAgentHost } from '../../../sub-agents/host';
import { subAgentsRouter } from './index';

const broker = createPendingPermissionRequestBroker({
  getExecutionSignal: () => undefined,
  onResponse: () => undefined,
  sendDismiss: () => undefined,
  sendRequest: () => undefined,
});
const caller = subAgentsRouter.createCaller({ getWindow: () => null });

let db: TestDb;
beforeEach(() => {
  db = freshDb();
  vi.spyOn(database, 'getDatabase').mockReturnValue(db);
});
afterEach(() => {
  broker.drain();
  vi.restoreAllMocks();
});

const ask = ({ chatId, subChatId }: { chatId: string; subChatId: string }) =>
  void broker.request(
    { chatId, subChatId, requestId: 'p1', type: 'bash', path: 'bun test', operation: 'bash' },
    null,
  );

describe('subAgents.byChat', () => {
  it('gives the link of a sub-agent and how it stands', async () => {
    seedParent(db, 'parent');
    const row = seedSubAgent(
      db,
      'parent',
      { composerModelId: 'gpt-5.6' },
      { state: 'failed', problem: 'Codex is not signed in.', endedAt: 7 },
    );

    expect(await caller.byChat({ chatId: row.chatId })).toEqual({
      id: row.id,
      chatId: row.chatId,
      subChatId: row.subChatId,
      parentChatId: 'parent',
      parentSubChatId: 'parent-1',
      agent: 'codex',
      model: 'gpt-5.6',
      title: 'Clean desk photo',
      state: 'failed',
      problem: 'Codex is not signed in.',
      startedAt: 1,
      endedAt: 7,
    });
  });

  it('says a working one needs permission while a request of it waits', async () => {
    seedParent(db, 'parent');
    const row = seedSubAgent(db, 'parent');
    const neighbour = seedSubAgent(db, 'parent');
    ask(row);

    expect((await caller.byChat({ chatId: row.chatId }))?.state).toBe('needs_permission');
    expect((await caller.byChat({ chatId: neighbour.chatId }))?.state).toBe('working');
    broker.drain();
    expect((await caller.byChat({ chatId: row.chatId }))?.state).toBe('working');
  });

  it('gives null for an ordinary chat and a missing one', async () => {
    seedParent(db, 'parent');

    expect(await caller.byChat({ chatId: 'parent' })).toBeNull();
    expect(await caller.byChat({ chatId: 'gone' })).toBeNull();
  });
});

describe('subAgents.parent', () => {
  it('names the chat it works for, and says when that is the bot', async () => {
    seedParent(db, 'parent');
    const { chatId } = seedSubAgent(db, 'parent');
    const parent = { parentChatId: 'parent', parentName: 'Chat parent', isBot: false };
    expect(await caller.parent({ chatId })).toEqual(parent);

    setPreference(db, BOT_HOME_KEY, { chatId: 'parent', subChatId: 'parent-1' });
    db.update(chats).set({ name: null }).where(eq(chats.id, 'parent')).run();
    const bot = { parentChatId: 'parent', parentName: 'Untitled chat', isBot: true };
    expect(await caller.parent({ chatId })).toEqual(bot);
    expect(await caller.parent({ chatId: 'parent' })).toBeNull();
  });
});

describe('lookups', () => {
  it('tell a sub-agent from its parent, and list what a tab started', async () => {
    seedParent(db, 'parent');
    const row = seedSubAgent(db, 'parent');

    expect(isSubAgent(row.subChatId)).toBe(true);
    expect(isSubAgent('parent-1')).toBe(false);
    expect(subAgentOf(row.subChatId)).toEqual(row);
    expect(await listSubAgents('parent-1')).toEqual([await caller.byChat({ chatId: row.chatId })]);
    expect(await listSubAgents(row.subChatId)).toEqual([]);
  });
});

describe('sub-agents:changed', () => {
  it('names the sub-agent and its parent, also when its wait for a yes starts or ends', () => {
    seedParent(db, 'parent');
    const row = seedSubAgent(db, 'parent');
    const send = vi.spyOn(client, 'broadcastToRenderer').mockImplementation(() => undefined);
    const told = ['sub-agents:changed', { chatId: row.chatId, parentChatId: 'parent' }];

    subAgentChanged(row);
    expect(send.mock.calls).toEqual([told]);

    const stop = watchSubAgentAsks();
    emitLiveChatEvent('socket:permission-request', { subChatId: row.subChatId });
    emitLiveChatEvent('socket:permission-dismiss', { subChatId: row.subChatId });
    emitLiveChatEvent('socket:permission-request', { subChatId: 'parent-1' });
    emitLiveChatEvent('socket:chunk', { subChatId: row.subChatId });
    expect(send.mock.calls).toEqual([told, told, told]);

    stop();
    emitLiveChatEvent('socket:permission-request', { subChatId: row.subChatId });
    expect(send).toHaveBeenCalledTimes(3);
  });
});

describe('subAgents.stopStartedBy', () => {
  it('stops only what the tab started', async () => {
    seedParent(db, 'parent');
    seedParent(db, 'neighbour');
    const mine = seedSubAgent(db, 'parent');
    const other = seedSubAgent(db, 'neighbour');
    vi.spyOn(client, 'broadcastToRenderer').mockImplementation(() => undefined);
    const stop = vi.spyOn(subAgentHost, 'stopTurns').mockResolvedValue();

    await caller.stopStartedBy({ subChatId: 'parent-1' });

    expect(stop).toHaveBeenCalledWith([mine.subChatId]);
    expect(subAgentOf(mine.subChatId)?.state).toBe('stopped');
    expect(subAgentOf(other.subChatId)?.state).toBe('working');
  });
});
