import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pendingToolApprovals } from '../claude/ask-user-question-approval';
import * as database from '../db';
import {
  chats,
  claudeCodeCredentials,
  flowRuns,
  flows,
  flowVersions,
  nodeRuns,
  projects,
  subChatMessages,
  subChats,
  tasks,
} from '../db/schema';
import { prWatches } from '../db/schema/pr-watches';
import { freshDb, type TestDb } from '../db/test-utils/fresh-db';
import { seedSubAgent } from '../db/repos/sub-agents/test-fixtures';
import * as limitWaits from '../limit-waits';
import {
  _clearActiveExecutionsForTests,
  setActiveExecution,
} from '../socket/streaming/execution-registry';
import type { LimitWait } from '../../../shared/types/limit-wait';
import { gatherBrief, listOpenTabs } from './gather';
import { hashText, readStoredRows, saveClosedAt, storeRows } from './store';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const DONE = 'Fixed the login bug. All tests pass.';
const ASK = 'Want me to open the pull request?';
const NOTICE = "You've hit your limit · resets 3pm";

let db: TestDb;
let waits: LimitWait[];

type Seed = {
  name?: string;
  ago?: number;
  mode?: string;
  provider?: string;
  parts?: unknown[];
};

function seedChat(id: string, text: string, seed: Seed = {}) {
  const updatedAt = new Date(Date.now() - (seed.ago ?? HOUR));
  db.insert(chats)
    .values({
      id,
      name: seed.name ?? `Chat ${id}`,
      projectId: 'p',
      accountId: 'login',
      provider: seed.provider ?? 'claude-code',
    })
    .run();
  db.insert(subChats)
    .values({ id: `${id}-1`, chatId: id, mode: seed.mode ?? 'agent', updatedAt })
    .run();
  const parts = [{ type: 'text', text }, ...(seed.parts ?? [{ type: 'tool-Bash', input: {} }])];
  db.insert(subChatMessages)
    .values({
      subChatId: `${id}-1`,
      seq: 0,
      message: JSON.stringify({ id: `${id}-m`, role: 'assistant', parts }),
    })
    .run();
}

/** Adds a later message to a seeded chat. */
function say(id: string, seq: number, role: string, text: string) {
  const parts = [{ type: 'text', text }];
  db.insert(subChatMessages)
    .values({
      subChatId: `${id}-1`,
      seq,
      message: JSON.stringify({ id: `${id}-m${seq}`, role, parts }),
    })
    .run();
}

function waitForLimit(id: string, state: LimitWait['state']) {
  const at = Date.now() + HOUR;
  waits.push({
    chatId: id,
    subChatId: `${id}-1`,
    provider: 'claude-code',
    state,
    kind: 'continue',
    restart: null,
    resetsAt: state === 'unknown' ? null : at,
    resumeAt: state === 'waiting' ? at : null,
    keepsAwake: false,
  });
}

/** Stops a chat at its usage limit, the way its last turn leaves it. */
function stopAtLimit(id: string, state: LimitWait['state'], seed: Seed = {}) {
  seedChat(id, NOTICE, seed);
  waitForLimit(id, state);
}

const watch = (id: string, phase: string) => ({
  chatId: id,
  subChatId: `${id}-1`,
  prUrl: `https://github.com/o/r/pull/${id}`,
  status: 'watching' as const,
  state: '{}',
  snapshot: JSON.stringify({ number: 7, title: 'Fix login', phase, failing: [], ignored: [] }),
});

const keys = (rows: Array<{ row: { key: string } }>) => rows.map(({ row }) => row.key);

beforeEach(() => {
  db = freshDb();
  vi.spyOn(database, 'getDatabase').mockReturnValue(db);
  waits = [];
  vi.spyOn(limitWaits, 'listLimitWaits').mockImplementation(() => waits);
  db.insert(projects).values({ id: 'p', name: 'Shop', path: '/shop' }).run();
  db.insert(claudeCodeCredentials).values({ id: 'login', type: 'claude-code' }).run();
});

afterEach(() => {
  pendingToolApprovals.clear();
  _clearActiveExecutionsForTests();
  vi.restoreAllMocks();
});

describe('gatherBrief', () => {
  it('lists an ask with the reply it answers, and keeps week-old ones apart', async () => {
    seedChat('a', ASK);
    seedChat('old', ASK, { ago: 9 * DAY });

    const { needs, older } = await gatherBrief(false);

    expect(needs).toMatchObject([
      {
        row: {
          key: 'ask:a-1',
          kind: 'ask',
          chat: 'Chat a',
          project: 'Shop',
          title: ASK,
          options: ['Yes', 'No'],
          reply: { messageId: 'a-m', textHash: hashText(ASK) },
        },
        unwritten: { accountId: 'login', text: ASK },
      },
    ]);
    expect(older).toEqual([]);
    expect(keys((await gatherBrief(true)).older)).toEqual(['ask:old-1']);
  });

  it('has no tab for a sub-agent: its news comes from its parent', () => {
    seedChat('a', ASK);
    seedSubAgent(db, 'a', { projectId: 'p' });

    expect(listOpenTabs(db)).toHaveLength(1);
  });

  it('drops an ask once its chat is running again or was archived', async () => {
    seedChat('running', ASK);
    seedChat('archived', ASK);
    setActiveExecution('running-1', new AbortController(), 7, {
      chatId: 'running',
      assistantMessageId: 'm',
    });
    db.update(chats).set({ archivedAt: new Date() }).run();
    db.insert(chats).values({ id: 'empty' }).run();

    expect((await gatherBrief(true)).needs).toEqual([]);
  });

  it('shows a live question with its real options, over the chat’s last words', async () => {
    seedChat('a', ASK);
    const question = {
      question: 'Which region?',
      header: 'Region',
      options: [
        { label: 'London', description: '' },
        { label: 'Paris', description: '' },
      ],
      multiSelect: false,
    };
    const hold = { chatId: 'a', subChatId: 'a-1', resolve: () => true };
    pendingToolApprovals.set('tool', { ...hold, questions: [question] });

    const [entry, ...rest] = (await gatherBrief(false)).needs;
    expect(rest).toEqual([]);
    expect(entry?.row).toMatchObject({
      kind: 'question',
      title: 'Which region?',
      options: ['London', 'Paris'],
      reply: { messageId: 'tool' },
    });

    pendingToolApprovals.set('tool', { ...hold, questions: [question, question] });
    expect((await gatherBrief(false)).needs[0]?.row).toMatchObject({ kind: 'review', reply: null });
  });

  it('lists the newest question first', async () => {
    seedChat('old', ASK, { ago: 5 * DAY });
    seedChat('new', ASK, { ago: HOUR });
    seedChat('middle', ASK, { ago: DAY });
    expect(keys((await gatherBrief(false)).needs)).toEqual([
      'ask:new-1',
      'ask:middle-1',
      'ask:old-1',
    ]);
  });

  it('shows the question a task stopped on, with its real options', async () => {
    seedChat('a', DONE);
    const options = [{ label: 'Run them all' }, { label: 'Skip them' }];
    const question = { header: 'Next step', question: 'How should I run the tests?', options };
    const agentSignal = { state: 'awaiting_input', summary: 'Done', questions: [question] };
    db.insert(tasks)
      .values({
        id: 't',
        projectId: 'p',
        description: 'Fix login',
        source: 'flow',
        status: 'needs_attention',
        result: { subChatId: 'a-1', agentSignal },
        createdAt: new Date(),
      })
      .run();
    db.update(chats).set({ taskId: 't' }).run();

    expect((await gatherBrief(false)).needs[0]?.row).toMatchObject({
      kind: 'question',
      title: 'How should I run the tests?',
      options: ['Run them all', 'Skip them'],
      chatId: 'a',
    });
  });

  it('offers to approve a plan waiting in a plan-mode chat', async () => {
    const input = { planId: 'plan', status: 'awaiting_approval', planText: '# Faster search' };
    seedChat('a', 'Here is the plan.', {
      mode: 'plan',
      parts: [{ type: 'tool-frink-plan', input }],
    });

    expect((await gatherBrief(false)).needs).toMatchObject([
      {
        row: { key: 'plan:a-1:plan', kind: 'plan', why: 'Faster search' },
        action: { kind: 'plan', planId: 'plan' },
      },
    ]);
  });

  it('dates a Flow approval and a task with no chat by when each began waiting', async () => {
    const since = new Date('2026-01-01T10:00:00Z');
    db.insert(tasks)
      .values({
        id: 'plan',
        description: 'Tidy up',
        source: 'manual',
        status: 'plan_ready',
        createdAt: since,
      })
      .run();
    db.insert(flows).values({ id: 'f', name: 'Release' }).run();
    db.insert(flowVersions).values({ id: 'v', flowId: 'f', versionNumber: 1, graph: {} }).run();
    db.insert(flowRuns).values({ id: 'run', flowVersionId: 'v', status: 'paused' }).run();
    db.insert(nodeRuns)
      .values({
        id: 'gate',
        flowRunId: 'run',
        nodeId: 'gate',
        blockType: 'approval',
        status: 'awaiting_input',
        createdAt: since,
      })
      .run();

    const waiting = { kind: 'review', chatId: null, since: since.getTime(), reply: null };
    expect((await gatherBrief(false)).needs.map(({ row }) => row)).toMatchObject([
      { ...waiting, key: 'task:plan', chat: 'Tidy up' },
      { ...waiting, key: 'approval:run', chat: 'Release' },
    ]);
  });

  it('lists a watched pull request once it is ready, opening its chat', async () => {
    seedChat('a', DONE);
    seedChat('b', DONE);
    db.insert(prWatches)
      .values([watch('a', 'ready'), watch('b', 'pending')])
      .run();

    const { needs, brief } = await gatherBrief(false);
    expect(needs.map(({ row }) => [row.kind, row.title])).toEqual([
      ['review', 'Pull request #7 is ready to merge'],
    ]);
    expect(brief.finished.map((line) => line.title)).toEqual(['Chat b']);
  });

  it('lists chats finished since the brief was closed, folding repeated runs', async () => {
    seedChat('before', DONE, { ago: 3 * HOUR });
    saveClosedAt(Date.now() - 2 * HOUR);
    seedChat('after', `**${DONE}**\n\nMore detail.`);
    seedChat('run-1', DONE, { name: 'Watch 2026-12-21T09:00:00.000Z' });
    seedChat('run-2', DONE, { name: 'Watch 2026-12-21T13:00:00.000Z', ago: HOUR / 2 });

    const { brief, done } = await gatherBrief(false);
    const { finished, quiet } = brief;
    expect(finished).toMatchObject([
      { title: 'Chat after', detail: DONE, target: { messageId: 'after-m' } },
    ]);
    // A catch-up goes back further than the last look, and leaves scheduled runs out.
    expect(done.map(({ chatId }) => chatId).sort()).toEqual(['after', 'before']);
    expect(quiet).toMatchObject([
      { title: 'Watch', detail: 'Ran 2 times, nothing needed', target: { chatId: 'run-2' } },
    ]);
  });

  it('lists a chat Frink will carry on after its limit as working, however long it waits', async () => {
    stopAtLimit('a', 'waiting');
    stopAtLimit('run', 'waiting', { name: 'Watch 2026-12-21T09:00:00.000Z' });
    stopAtLimit('weekly', 'waiting', { ago: 8 * DAY });
    say('weekly', 1, 'user', 'Carry on.');
    db.insert(prWatches).values(watch('a', 'ready')).run();

    const { needs, brief } = await gatherBrief(false);
    expect(needs).toEqual([]);
    expect(brief).toMatchObject({ finished: [], quiet: [] });
    expect(brief.working.map(({ target }) => target)).toEqual([
      { chatId: 'a', subChatId: 'a-1', messageId: 'a-m' },
      { chatId: 'run', subChatId: 'run-1', messageId: 'run-m' },
      { chatId: 'weekly', subChatId: 'weekly-1' },
    ]);
    expect(brief.working[0]).toMatchObject({
      title: 'Chat a',
      detail: expect.stringMatching(/^Claude usage limit reached\. Carries on by itself /),
    });
    expect(limitWaits.listLimitWaits).toHaveBeenCalledOnce();
  });

  it.each([
    ['unknown', /couldn't tell when it resets, so it won't carry on by itself/],
    ['stopped', /after 3 tries, so Frink stopped/],
    ['off', /^Claude usage limit reached\. It resets /],
    ['moved', /on another login now, so it won't carry on by itself/],
  ] as const)(
    'asks for the person when a limited chat stays stopped: %s',
    async (state, reason) => {
      stopAtLimit('a', state);

      const { needs, brief } = await gatherBrief(false);
      expect(needs).toMatchObject([
        {
          row: { kind: 'review', chatId: 'a', title: expect.stringMatching(reason), options: [] },
          action: { kind: 'open' },
        },
      ]);
      expect(brief).toMatchObject({ finished: [], working: [] });

      const { reply } = needs[0].row;
      storeRows([{ subChatId: 'a-1', textHash: reply?.textHash ?? '', dismissed: true }]);
      expect((await gatherBrief(false)).needs).toEqual([]);
      // The next limit can say exactly the same words, and is news.
      say('a', 1, 'assistant', NOTICE);
      expect((await gatherBrief(false)).needs).toHaveLength(1);
    },
  );

  it('never offers a plan for approval while the change asked of it waits for a limit', async () => {
    const input = { planId: 'plan', status: 'awaiting_approval', planText: '# Faster search' };
    for (const id of ['a', 'queued']) {
      const parts = [{ type: 'tool-frink-plan', input }];
      seedChat(id, 'Here is the plan.', { mode: 'plan', parts });
      say(id, 1, 'user', 'Use Postgres instead');
      say(id, 2, 'assistant', NOTICE);
      waitForLimit(id, 'waiting');
    }
    // The Work Queue lists this one too, through the chat its task names.
    db.insert(tasks)
      .values({
        description: 'Search',
        source: 'manual',
        status: 'plan_ready',
        result: { chatId: 'queued' },
      })
      .run();

    const { needs, brief } = await gatherBrief(false);
    expect(needs.map(({ row, action }) => [row.chatId, action.kind])).toEqual([['queued', 'open']]);
    expect(brief.working.map(({ title }) => title)).toEqual(['Chat a']);
  });

  it('uses the words written for a reply and hides a dismissed one, until the chat says more', async () => {
    seedChat('a', ASK);
    seedChat('codex', ASK, { provider: 'codex' });
    const line = { title: 'Open it for review?', why: 'It is ready.', options: ['Yes please'] };
    storeRows([{ subChatId: 'a-1', textHash: hashText(ASK), line }]);

    const { needs } = await gatherBrief(false);
    expect(needs.find(({ row }) => row.chatId === 'a')).toMatchObject({
      row: { ...line, asked: ASK },
    });
    expect(needs.some((entry) => entry.unwritten)).toBe(false);

    storeRows([{ subChatId: 'a-1', textHash: hashText(ASK), dismissed: true }]);
    expect(readStoredRows()['a-1']).toMatchObject({ line, dismissed: true });
    expect(keys((await gatherBrief(false)).needs)).toEqual(['ask:codex-1']);

    say('a', 1, 'assistant', 'Should I also merge it?');
    expect(keys((await gatherBrief(false)).needs)).toContain('ask:a-1');
  });

  it('forgets what it kept about a chat that was archived', () => {
    seedChat('a', ASK);
    storeRows([{ subChatId: 'a-1', textHash: 'x', dismissed: true }]);
    db.update(chats).set({ archivedAt: new Date() }).run();
    storeRows([]);
    expect(readStoredRows()).toEqual({});
  });
});
