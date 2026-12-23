import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as composer from '../../../../chat-composer';
import { prepareExplain } from '../../../../claude/explain';
import * as credentials from '../../../../credentials';
import * as database from '../../../../db';
import * as schema from '../../../../db/schema';
import { seedFlowRun } from '../../../../db/test-utils/flow-fixtures';
import { freshDb, type TestDb } from '../../../../db/test-utils/fresh-db';
import * as sessions from '../../../../socket/claude-session-registry';
import * as wakeHolds from '../../../../socket/claude-wake-hold';
import * as socketClient from '../../../../socket/client';
import * as codexSessions from '../../../../socket/codex-session';
import {
  deleteActiveExecution,
  setActiveExecution,
} from '../../../../socket/streaming/execution-registry';
import { switchChatAccount } from '.';

let db: TestDb;

const ACCOUNTS = {
  personal: { label: 'Personal', type: 'claude-code', token: 'oauth' },
  'api-key': { label: 'API key', type: 'claude-code', token: 'sk-ant-api' },
  codex: { label: 'OpenAI', type: 'codex', token: 'codex' },
  'signed-out': { label: 'Work', type: 'claude-code', token: null },
  grok: { label: 'Grok', type: 'grok', token: 'grok' },
} as const;

const spies = {
  retire: vi.fn(),
  release: vi.fn(),
  clearCodex: vi.fn(),
  broadcast: vi.fn(),
  modeEcho: vi.fn(),
};

beforeEach(async () => {
  db = freshDb();
  vi.spyOn(database, 'getDatabase').mockReturnValue(db);
  vi.spyOn(credentials, 'getClaudeCodeTokenById').mockImplementation(async (id) => {
    const account = Object.entries(ACCOUNTS).find(([key]) => key === id)?.[1];
    if (!account) throw new Error(`No fixture account ${id}`);
    return { label: account.label, type: account.type, token: account.token, isApiKey: false };
  });
  vi.spyOn(sessions, 'retireRetainedSession').mockImplementation(spies.retire);
  vi.spyOn(wakeHolds, 'releaseWakeHold').mockImplementation(spies.release);
  vi.spyOn(codexSessions, 'clearCodexSession').mockImplementation(spies.clearCodex);
  vi.spyOn(composer, 'broadcastComposerChange').mockImplementation(spies.broadcast);
  vi.spyOn(socketClient, 'sendSubChatModeChange').mockImplementation(spies.modeEcho);
  await db.insert(schema.projects).values({ id: 'p1', name: 'p1', path: '/repos/p1' });
  await db
    .insert(schema.claudeCodeCredentials)
    .values(
      Object.entries(ACCOUNTS).map(([id, a]) => ({ id, accountLabel: a.label, type: a.type })),
    );
  await db
    .insert(schema.chats)
    .values({ id: 'c1', projectId: 'p1', accountId: 'personal', provider: 'claude-code' });
  await db.insert(schema.subChats).values([
    { id: 's1', chatId: 'c1', sessionId: 'claude-1', mode: 'plan' },
    { id: 's2', chatId: 'c1', sessionId: 'claude-2', mode: 'agent' },
  ]);
});

afterEach(() => {
  vi.restoreAllMocks();
  for (const spy of Object.values(spies)) spy.mockReset();
});

const chat = async () => (await db.select().from(schema.chats).where(eq(schema.chats.id, 'c1')))[0];
const tabs = async () =>
  (await db.select().from(schema.subChats).orderBy(schema.subChats.id)).map((s) => ({
    sessionId: s.sessionId,
    mode: s.mode,
  }));

describe('switchChatAccount', () => {
  it('moves to another login of the same provider and keeps every tab resumable', async () => {
    await expect(switchChatAccount('c1', 'api-key')).resolves.toEqual({
      providerChanged: false,
      modesReset: [],
    });

    expect((await chat()).accountId).toBe('api-key');
    expect(await tabs()).toEqual([
      { sessionId: 'claude-1', mode: 'plan' },
      { sessionId: 'claude-2', mode: 'agent' },
    ]);
    expect(spies.retire.mock.calls).toEqual([
      ['s1', 'credential-change'],
      ['s2', 'credential-change'],
    ]);
    expect(spies.release).toHaveBeenCalledTimes(2);
    expect(spies.clearCodex).not.toHaveBeenCalled();
    expect(spies.broadcast).toHaveBeenCalledWith({ kind: 'accounts', projectId: 'p1' });
  });

  it('stops a Claude that waits on the old login for something to explain', async () => {
    let waiting: AbortSignal | undefined;
    prepareExplain('c1', {
      findLogin: () => credentials.getClaudeCodeTokenById('personal'),
      ask: async (_login, _question, { signal }) => {
        waiting = signal;
        return new Promise(() => {});
      },
    });
    await vi.waitFor(() => expect(waiting?.aborted).toBe(false));

    await switchChatAccount('c1', 'api-key');
    expect(waiting?.aborted).toBe(true);
  });

  it('moves to another provider: sessions dropped, Codex cache cleared, Plan tabs back to Agent', async () => {
    await expect(switchChatAccount('c1', 'codex')).resolves.toEqual({
      providerChanged: true,
      modesReset: ['plan'],
    });

    expect(await chat()).toMatchObject({ accountId: 'codex', provider: 'codex' });
    expect(await tabs()).toEqual([
      { sessionId: null, mode: 'agent' },
      { sessionId: null, mode: 'agent' },
    ]);
    expect(spies.clearCodex).toHaveBeenCalledWith('c1');
    expect(spies.modeEcho).toHaveBeenCalledWith({ chatId: 'c1', subChatId: 's1', mode: 'agent' });
    expect(spies.retire).toHaveBeenCalledTimes(2);
  });

  it('refuses while a tab is still running, changing nothing', async () => {
    setActiveExecution('s2', new AbortController());
    try {
      await expect(switchChatAccount('c1', 'codex')).rejects.toMatchObject({
        code: 'PRECONDITION_FAILED',
        message: 'This chat is still working. Wait for it or stop it, then switch.',
      });
    } finally {
      deleteActiveExecution('s2');
    }

    expect(await chat()).toMatchObject({ accountId: 'personal', provider: 'claude-code' });
    expect((await tabs()).map((t) => t.sessionId)).toEqual(['claude-1', 'claude-2']);
    expect(spies.retire).not.toHaveBeenCalled();
  });

  it('keeps a chat inside a running Flow on its provider, but lets it change login', async () => {
    const { flowRunId } = await seedFlowRun(db, { nodes: [], edges: [] });
    await db
      .update(schema.flowRuns)
      .set({ triggerContext: { subChatId: 's1' } })
      .where(eq(schema.flowRuns.id, flowRunId));

    await expect(switchChatAccount('c1', 'codex')).rejects.toMatchObject({
      message:
        'This chat is part of a running Flow. Pick another Claude login, or cancel the Flow run first.',
    });
    expect((await chat()).provider).toBe('claude-code');

    await expect(switchChatAccount('c1', 'api-key')).resolves.toMatchObject({
      providerChanged: false,
    });
  });

  it.each([
    ['signed-out', "Work isn't signed in on this computer. Sign in from Settings, then switch."],
    ['grok', "Grok can't run chats in this version of Frink yet."],
  ] as const)('refuses a %s login before touching the chat', async (accountId, message) => {
    await expect(switchChatAccount('c1', accountId)).rejects.toMatchObject({ message });

    expect((await chat()).accountId).toBe('personal');
    expect((await tabs()).map((t) => t.sessionId)).toEqual(['claude-1', 'claude-2']);
  });

  it('does nothing when the chat already uses that login', async () => {
    await expect(switchChatAccount('c1', 'personal')).resolves.toEqual({
      providerChanged: false,
      modesReset: [],
    });

    expect(spies.retire).not.toHaveBeenCalled();
    expect(spies.broadcast).not.toHaveBeenCalled();
  });
});
