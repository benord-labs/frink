import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as database from '../../db';
import { chats, projects, subChatMessages, subChats, tasks } from '../../db/schema';
import { seedFlowRun } from '../../db/test-utils/flow-fixtures';
import { freshDb, type TestDb } from '../../db/test-utils/fresh-db';
import { seedSubAgent } from '../../db/repos/sub-agents/test-fixtures';

const fixture = vi.hoisted(() => ({
  pending: vi.fn(),
  questions: vi.fn(),
  list: vi.fn(),
  counts: vi.fn(),
  activity: vi.fn(),
  agents: vi.fn(),
}));
vi.mock('electron', () => ({ app: { getVersion: () => '9.9.9' } }));
vi.mock('./chat', () => ({ subChatActivity: fixture.activity }));
vi.mock('../../claude/ask-user-question-approval', () => ({
  listPendingQuestionSubChatIds: fixture.pending,
}));
vi.mock('./context', () => ({
  executionReady: () => true,
  mobileCallers: {
    tasks: { listPaginated: fixture.list, workQueueOverviewCounts: fixture.counts },
  },
  record: (value: unknown) => (value && typeof value === 'object' ? value : {}),
  text: (value: unknown, fallback = '') => (typeof value === 'string' ? value : fallback),
}));
vi.mock('./questions', () => ({
  mobileQuestions: fixture.questions,
  mobilePermissions: () => [],
  parkedQuestion: () => null,
}));
// The lookup stays real; only the counts are stubbed so each test controls its queries.
vi.mock('../live-activity/counts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../live-activity/counts')>()),
  readAgentCounts: fixture.agents,
}));
import { BOT_PROFILE } from '../../../../shared/types/bot';
import type { MobileBot } from '../../../../shared/types/remote/mobile-bot';
import { appStorage, saveApp } from '../../apps/installed';
import { createKeepAwakeService, setKeepAwakeService } from '../../power';
import { frinkHost, readMobileChats, readMobileOverview } from './read';

const APP = { id: 'stockroom', name: 'Stockroom', page: '/', origin: 'http://127.0.0.1:24000' };
const BOT: MobileBot = {
  profile: BOT_PROFILE,
  status: 'idle',
  needsYou: false,
  lastLine: null,
  unread: false,
  chatId: null,
};

/** A computer on battery with `percent` left, or on its charger. */
function runOn(percent: number | null) {
  const noSwitch = { get: () => undefined, set: () => {} };
  const power = {
    blocker: { start: () => 1, stop: () => {} },
    isOnBattery: () => percent !== null,
    watchPowerSource: () => () => {},
    onQuit: () => () => {},
    readBatteryPercent: async () => percent,
  };
  setKeepAwakeService(createKeepAwakeService(power, noSwitch, noSwitch));
}

let db: TestDb;
beforeEach(() => {
  vi.clearAllMocks();
  db = freshDb();
  vi.spyOn(database, 'getDatabase').mockReturnValue(db);
  vi.spyOn(frinkHost, 'bot').mockResolvedValue(BOT);
  // Its own, so a test that counts the chats' queries hears nothing of the apps'.
  const installed = freshDb();
  appStorage.getDatabase = () => installed;
  fixture.pending.mockReturnValue([]);
  fixture.list.mockResolvedValue({ items: [], hasMore: false });
  fixture.counts.mockResolvedValue({ review: 0, running: 0, queued: 0 });
  fixture.activity.mockReturnValue('idle');
  runOn(null);
  fixture.agents.mockResolvedValue({ running: 0, needsYou: 0 });
  fixture.questions.mockImplementation(async (chatId: string, subChatId: string) => [
    { id: subChatId, chatId, subChatId },
  ]);
});

const at = (seconds: number) => new Date(seconds * 1000);

describe('mobile chat list', () => {
  beforeEach(async () => {
    await db.insert(projects).values({ id: 'project', name: 'Frink', path: '/tmp/frink' });
    await db.insert(chats).values([
      { id: 'chat-a', name: 'Alpha', projectId: 'project', createdAt: at(1000) },
      { id: 'chat-b', name: null, createdAt: at(5000) },
      // A recent rename moves chats.updated_at, which must not reorder the list.
      { id: 'chat-c', name: 'Gamma', createdAt: at(1000), updatedAt: at(9900) },
      { id: 'chat-d', name: 'Delta', createdAt: at(1000) },
      { id: 'archived', name: 'Hidden', createdAt: at(9000), archivedAt: at(9000) },
    ]);
    await db.insert(subChats).values([
      { id: 'sub-a1', chatId: 'chat-a', updatedAt: at(2000) },
      { id: 'sub-a2', chatId: 'chat-a', updatedAt: at(7000) },
      { id: 'sub-c', chatId: 'chat-c', updatedAt: at(3000) },
      { id: 'sub-d', chatId: 'chat-d', updatedAt: at(3000) },
    ]);
  });

  it('leaves a sub-agent out of the list and of a search for its name', async () => {
    await db.insert(chats).values({ id: 'parent', name: 'Parent' });
    await db.insert(subChats).values({ id: 'parent-1', chatId: 'parent' });
    seedSubAgent(db, 'parent');

    const { items } = await readMobileChats({ limit: 50 });
    expect(items.map((chat) => chat.id).sort()).toEqual([
      'chat-a',
      'chat-b',
      'chat-c',
      'chat-d',
      'parent',
    ]);
    expect((await readMobileChats({ limit: 50, query: 'desk photo' })).items).toEqual([]);
  });

  it('orders by last message activity, breaks same-second ties by id, and pages by limit', async () => {
    fixture.activity.mockImplementation((id: string) => (id === 'sub-d' ? 'running' : 'idle'));
    const queries = vi.spyOn(db.$client, 'prepare');
    const page = await readMobileChats({ limit: 3 });
    expect(page).toEqual({
      items: [
        {
          id: 'chat-a',
          name: 'Alpha',
          projectId: 'project',
          projectName: 'Frink',
          lastActiveAt: at(7000).toISOString(),
          activity: 'idle',
          kind: 'chat',
        },
        {
          id: 'chat-b',
          name: 'Untitled chat',
          projectId: null,
          projectName: null,
          lastActiveAt: at(5000).toISOString(),
          activity: 'idle',
          kind: 'chat',
        },
        expect.objectContaining({ id: 'chat-d', activity: 'running' }),
      ],
      hasMore: true,
    });
    // One page query, one sub-chat lookup for the page's activity and one for its last words.
    expect(queries).toHaveBeenCalledTimes(3);
    expect(queries.mock.calls[0][0]).toMatch(
      /order by "last_active_at" desc, "chats"\."id" desc limit \?$/,
    );
    expect(queries.mock.calls[0][0]).not.toContain('messages');

    const all = await readMobileChats({ limit: 4 });
    expect(all.items.map((chat) => chat.id)).toEqual(['chat-a', 'chat-b', 'chat-d', 'chat-c']);
    expect(all.hasMore).toBe(false);
  });

  it('reports the busiest conversation and marks only Flow-run chats as Flows', async () => {
    const { flowRunId } = await seedFlowRun(db, { nodes: [], edges: [] });
    await db.insert(tasks).values([
      { id: 'flow-task', description: 'Step', source: 'flow', flowRunId },
      { id: 'manual-task', description: 'Fix it', source: 'manual' },
    ]);
    await db.insert(chats).values([
      { id: 'flow-chat', name: 'Step', taskId: 'flow-task', createdAt: at(9990) },
      { id: 'task-chat', name: 'Fix it', taskId: 'manual-task', createdAt: at(9980) },
    ]);
    fixture.activity.mockImplementation((id: string) =>
      id === 'sub-a1' ? 'background' : id === 'sub-a2' ? 'running' : 'idle',
    );
    const page = await readMobileChats({ limit: 3 });
    expect(page.items.map(({ id, kind, activity }) => ({ id, kind, activity }))).toEqual([
      { id: 'flow-chat', kind: 'flow', activity: 'idle' },
      { id: 'task-chat', kind: 'chat', activity: 'idle' },
      { id: 'chat-a', kind: 'chat', activity: 'running' },
    ]);
  });

  it('marks a chat whose plan waits for Approve, but not a Flow step’s', async () => {
    const { flowRunId } = await seedFlowRun(db, { nodes: [], edges: [] });
    await db.insert(tasks).values({ id: 'step', description: 'Step', source: 'flow', flowRunId });
    await db.insert(chats).values({ id: 'flow-chat', taskId: 'step', createdAt: at(1) });
    await db.insert(subChats).values([
      { id: 'sub-flow', chatId: 'flow-chat', mode: 'plan', updatedAt: at(10) },
      { id: 'sub-b', chatId: 'chat-b', mode: 'plan', updatedAt: at(10) },
      { id: 'sub-c2', chatId: 'chat-c', mode: 'plan', updatedAt: at(10) },
    ]);
    const plan = (subChatId: string, status: string) => ({
      subChatId,
      seq: 0,
      message: JSON.stringify({
        role: 'assistant',
        parts: [
          { type: 'tool-frink-plan', input: { planId: subChatId, summary: 'Count boxes', status } },
        ],
      }),
    });
    await db.insert(subChatMessages).values([
      plan('sub-flow', 'awaiting_approval'),
      plan('sub-b', 'awaiting_approval'),
      plan('sub-c2', 'approved'),
      // In Agent mode an old plan is no longer asked about.
      plan('sub-a1', 'awaiting_approval'),
    ]);
    const { items } = await readMobileChats();
    expect(items.filter((chat) => chat.planOpen).map((chat) => chat.id)).toEqual(['chat-b']);
    // Older phones and quiet chats see no new field.
    expect(items.find((chat) => chat.id === 'chat-a')).not.toHaveProperty('planOpen');
  });

  it('says what the newest conversation said last, and nothing once the person answered', async () => {
    const says = (subChatId: string, seq: number, role: string, text: string) => ({
      subChatId,
      seq,
      message: JSON.stringify({ id: `${subChatId}-${seq}`, role, parts: [{ type: 'text', text }] }),
    });
    await db
      .insert(subChatMessages)
      .values([
        says('sub-a1', 0, 'assistant', 'An older conversation.'),
        says('sub-a2', 0, 'user', 'Count the boxes'),
        says('sub-a2', 1, 'assistant', 'There are **40 boxes**.\n\nI counted them twice.'),
        says('sub-c', 0, 'assistant', 'Done.'),
        says('sub-c', 1, 'user', 'Now the crates'),
        says('sub-d', 0, 'assistant', 'Each photo is too large.\n\nShould I make them smaller?'),
      ]);
    const { items } = await readMobileChats();
    const said = new Map(items.map((chat) => [chat.id, chat.says]));
    expect(said.get('chat-a')).toContain('There are 40 boxes.');
    expect(items.find((chat) => chat.id === 'chat-c')).not.toHaveProperty('says');
    expect(said.get('chat-d')).toBe('Should I make them smaller?');
    expect(items.find((chat) => chat.id === 'chat-b')).not.toHaveProperty('says');
  });

  it('returns the newest 30 by default', async () => {
    await db
      .insert(chats)
      .values(
        Array.from({ length: 27 }, (_, index) => ({ id: `extra-${index}`, createdAt: at(1) })),
      );
    const page = await readMobileChats();
    expect(page.items).toHaveLength(30);
    expect(page.hasMore).toBe(true);
  });

  it('searches chat and project names case-insensitively, taking LIKE wildcards literally', async () => {
    await db.insert(projects).values({ id: 'payments', name: 'Payments_API', path: '/tmp/pay' });
    await db.insert(chats).values([
      { id: 'percent', name: 'Ship 100% coverage' },
      { id: 'thousand', name: 'Ship 1000 tests' },
      { id: 'path', name: 'Fix C:\\temp path' },
      { id: 'underscore', name: 'Refactor', projectId: 'payments' },
      { id: 'lookalike', name: 'PaymentsXAPI notes' },
    ]);
    const ids = async (query: string) =>
      (await readMobileChats({ query })).items.map((chat) => chat.id).sort();
    expect(await ids('100%')).toEqual(['percent']);
    expect(await ids('payments_api')).toEqual(['underscore']);
    expect(await ids('c:\\t')).toEqual(['path']);
    expect(await ids('SHIP')).toEqual(['percent', 'thousand']);
    expect(await ids('frink')).toEqual(['chat-a']);
  });
});

describe('mobile overview', () => {
  it('windows each section and reports server counts, more and item activity', async () => {
    fixture.counts.mockResolvedValue({ review: 45, running: 1, queued: 7 });
    const task = {
      description: 'Review',
      result: null,
      effectiveStatus: 'done',
      linkedChatId: null,
      flowRunId: null,
      projectName: 'Frink',
      createdAt: at(1000),
      startedAt: at(2000),
      completedAt: at(3000),
    };
    fixture.list.mockImplementation(async ({ workQueueSection }: { workQueueSection: string }) =>
      workQueueSection === 'attention'
        ? {
            items: [
              { ...task, id: 'done' },
              { ...task, id: 'new', startedAt: null, completedAt: null, projectName: null },
              { ...task, id: 'failed', effectiveStatus: 'failed', recoveryKind: 'retry' },
              // A Flow row recovers through its run's stopped step, pinned for the request.
              {
                ...task,
                id: 'flow',
                effectiveStatus: 'failed',
                flowRunId: 'run',
                recoveryKind: 'continue',
                confirmSideEffects: false,
                recoveryNodeRunId: 'step',
              },
              // Only a row that offers recovery carries its kind: this phone can't confirm.
              {
                ...task,
                id: 'command',
                effectiveStatus: 'failed',
                flowRunId: 'run-2',
                recoveryKind: 'retry',
                confirmSideEffects: true,
                recoveryNodeRunId: 'cmd',
              },
            ],
            hasMore: true,
          }
        : { items: [], hasMore: false },
    );
    const result = await readMobileOverview({ limits: { attention: 50 } });
    expect(fixture.list.mock.calls.map(([input]) => input)).toEqual([
      { workQueueSection: 'attention', collapseByFlow: true, limit: 50 },
      { workQueueSection: 'running', collapseByFlow: true, limit: 20 },
    ]);
    expect(result).toMatchObject({
      appVersion: '9.9.9',
      counts: { attention: 45, running: 1 },
      more: { attention: true, running: false },
      queue: [
        {
          id: 'done',
          section: 'attention',
          projectName: 'Frink',
          activityAt: at(3000).toISOString(),
          // Row actions follow the queue's display status.
          actions: ['completeTask'],
        },
        { id: 'new', section: 'attention', projectName: null, activityAt: at(1000).toISOString() },
        { id: 'failed', actions: ['continueTask'], recoveryKind: 'retry' },
        {
          id: 'flow',
          actions: ['continueTask'],
          recoveryKind: 'continue',
          recoveryNodeRunId: 'step',
        },
        { id: 'command', actions: [] },
      ],
    });
    const item = (id: string) => result.queue.find((entry) => entry.id === id);
    expect(item('done')).not.toHaveProperty('recoveryKind');
    expect(item('flow')).not.toHaveProperty('confirmSideEffects');
    expect(item('command')).not.toHaveProperty('recoveryKind');
    expect(item('command')).not.toHaveProperty('recoveryNodeRunId');

    // A phone that asks before a Retry with side effects is offered it, with the step to pin.
    const confirming = await readMobileOverview({ confirmsSideEffects: true });
    expect(confirming.queue.find((entry) => entry.id === 'command')).toMatchObject({
      actions: ['continueTask'],
      recoveryKind: 'retry',
      confirmSideEffects: true,
      recoveryNodeRunId: 'cmd',
    });
  });

  it('batches pending identities without reading transcripts and preserves question order', async () => {
    await db.insert(chats).values({ id: 'chat' });
    await db.insert(subChats).values(
      Array.from({ length: 20 }, (_, index) => ({
        id: `sub-${index}`,
        chatId: 'chat',
      })),
    );
    const ids = Array.from({ length: 20 }, (_, index) => `sub-${19 - index}`);
    fixture.pending.mockReturnValue(['deleted-sub', ...ids]);
    const queries = vi.spyOn(db.$client, 'prepare');
    const result = await readMobileOverview();
    expect(result.questions.map((question) => question.id)).toEqual(ids);
    expect(result.executionReady).toBe(true);
    expect(fixture.questions).toHaveBeenCalledTimes(20);
    expect(fixture.questions).not.toHaveBeenCalledWith(
      expect.anything(),
      'deleted-sub',
      expect.anything(),
    );
    expect(queries).toHaveBeenCalledTimes(1);
    expect(queries.mock.calls[0][0]).not.toContain('messages');
  });

  it('reports the same agent counts as the Live Activity', async () => {
    fixture.agents.mockResolvedValue({ running: 3, needsYou: 1 });
    expect((await readMobileOverview({ limits: { attention: 1 } })).agents).toEqual({
      running: 3,
      needsYou: 1,
    });
  });

  it('sends the charge only while the computer runs on battery', async () => {
    expect(await readMobileOverview()).not.toHaveProperty('batteryPercent');
    runOn(18);
    expect((await readMobileOverview()).batteryPercent).toBe(18);
  });

  it('does not query sub-chats when no questions are pending', async () => {
    const queries = vi.spyOn(db.$client, 'prepare');
    expect((await readMobileOverview()).questions).toEqual([]);
    expect(queries).not.toHaveBeenCalled();
  });

  it('lists the installed apps, without what the phone has no use for', async () => {
    saveApp({ ...APP, description: 'Phones', icon: null, mcp: null, local: null });
    expect((await readMobileOverview()).apps).toEqual([
      { ...APP, state: 'running', hasIcon: false },
    ]);
  });
});
