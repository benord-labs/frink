import type {
  HookCallback,
  PostToolUseFailureHookInput,
  PostToolUseHookInput,
  SDKBackgroundTasksChangedMessage,
  SDKMessage,
  SDKTaskNotificationMessage,
  SDKTaskProgressMessage,
  SDKTaskStartedMessage,
  SDKToolProgressMessage,
} from '@anthropic-ai/claude-agent-sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentActivityPayload } from '../../../../shared/types/wake-hold/agent-activity';
import captured from '../streaming/__fixtures__/workflow-task-progress.json';
import type { PermissionResponse } from '../streaming/pending-permission/request';
import { createPendingPermissionRequestBroker } from '../streaming/pending-permission/request';
import { runAsAgent } from './asking';
import { agentMessageHook, agentMessagesIn, formatAgentMessages } from './messages';
import { __resetAgentActivityPublishForTest, setAgentActivityPublisher } from './publish';
import {
  __resetAgentActivityForTest,
  endAgentActivity,
  ignoreAgentActivity,
  listAgentActivity,
  noteAgentActivityFrame,
  noteAgentRequest,
  queueAgentMessage,
  readAgentActivity,
  setAgentActivityChatResolver,
} from './record';

const CHAT = 'sub-1';
const UUID: SDKMessage['uuid'] = '00000000-0000-4000-8000-000000000000';
const note = (frame: SDKMessage, now = 1_000) => noteAgentActivityFrame(CHAT, frame, now);
const agents = () => readAgentActivity(CHAT).agents;
const agent = (id: string) => agents().find((entry) => entry.id === id);

const started = (extra: Partial<SDKTaskStartedMessage> = {}): SDKTaskStartedMessage => ({
  type: 'system',
  subtype: 'task_started',
  task_id: 'task-1',
  run_id: 'r1',
  tool_use_id: 'call-1',
  description: 'Explore the auth module',
  subagent_type: 'Explore',
  task_type: 'local_agent',
  uuid: UUID,
  session_id: 'sess-1',
  ...extra,
});

const progress = (extra: Partial<SDKTaskProgressMessage> = {}): SDKTaskProgressMessage => ({
  type: 'system',
  subtype: 'task_progress',
  task_id: 'task-1',
  run_id: 'r1',
  description: 'Explore the auth module',
  usage: { total_tokens: 10, tool_uses: 3, duration_ms: 100 },
  uuid: UUID,
  session_id: 'sess-1',
  ...extra,
});

const notification = (
  extra: Partial<SDKTaskNotificationMessage> = {},
): SDKTaskNotificationMessage => ({
  type: 'system',
  subtype: 'task_notification',
  task_id: 'task-1',
  run_id: 'r1',
  status: 'completed',
  output_file: '/tmp/out',
  summary: 'Found the refresh race in lock.ts',
  uuid: UUID,
  session_id: 'sess-1',
  ...extra,
});

const heartbeat = (extra: Partial<SDKToolProgressMessage>): SDKToolProgressMessage => ({
  type: 'tool_progress',
  tool_use_id: 'g1',
  tool_name: 'Grep',
  parent_tool_use_id: 'call-1',
  elapsed_time_seconds: 1,
  uuid: UUID,
  session_id: 'sess-1',
  ...extra,
});

type Use = { id: string; name: string; input: Record<string, string> };
type ResultBlock = { type: 'tool_result'; tool_use_id: string; content: string };
type Fragment = {
  type: 'assistant' | 'user';
  parent_tool_use_id: string | null;
  content: (ResultBlock | (Use & { type: 'tool_use' }))[];
  tool_use_result?: { success: boolean };
};

/** An assistant or user frame with only the fields the record reads. */
function frame({ content, ...rest }: Fragment): SDKMessage {
  // SAFETY: the record reads only type, parent_tool_use_id, tool_use_result and message.content.
  return { ...rest, uuid: UUID, session_id: 'sess-1', message: { content } } as SDKMessage;
}

const toolUse = (use: Use) => ({ type: 'tool_use' as const, ...use });
const toolResult = (toolUseId: string): ResultBlock => ({
  type: 'tool_result',
  tool_use_id: toolUseId,
  content: 'ok',
});

const subagentTools = (...uses: Use[]) =>
  frame({ type: 'assistant', parent_tool_use_id: 'call-1', content: uses.map(toolUse) });
const subagentResult = (toolUseId: string) =>
  frame({ type: 'user', parent_tool_use_id: 'call-1', content: [toolResult(toolUseId)] });
const mainCall = (use: Use) =>
  frame({ type: 'assistant', parent_tool_use_id: null, content: [toolUse(use)] });
const mainResult = (toolUseId: string, success: boolean) =>
  frame({
    type: 'user',
    parent_tool_use_id: null,
    content: [toolResult(toolUseId)],
    tool_use_result: { success },
  });

type RosterTask = SDKBackgroundTasksChangedMessage['tasks'][number];

const roster = (
  ...tasks: Pick<RosterTask, 'task_id' | 'task_type' | 'ambient'>[]
): SDKBackgroundTasksChangedMessage => ({
  type: 'system',
  subtype: 'background_tasks_changed',
  tasks: tasks.map((task) => ({ description: `run ${task.task_id}`, ...task })),
  uuid: UUID,
  session_id: 'sess-1',
});

/** The CLI's own progress frame for a running workflow, captured from a real run. */
const capturedRunning: SDKTaskProgressMessage = {
  ...captured.running,
  type: 'system',
  subtype: 'task_progress',
  uuid: UUID,
  session_id: 'sess-1',
};

const workflowStarted = () =>
  started({
    task_id: 'wf',
    task_type: 'local_workflow',
    workflow_name: 'review-pr',
    tool_use_id: 'wf-call',
    subagent_type: undefined,
  });

type SnapshotAgent = {
  index: number;
  label: string;
  state: 'start' | 'done';
  agentId?: string;
  startedAt?: number;
  resultPreview?: string;
};

/** A progress frame of workflow `wf` carrying the CLI's snapshot of its agents. */
const snapshot = (...members: SnapshotAgent[]) =>
  Object.assign(progress({ task_id: 'wf' }), {
    workflow_progress: members.map((member) => ({ type: 'workflow_agent', ...member })),
  });
const wfMembers = () => agents().filter((entry) => entry.parentId === 'wf');

const published: AgentActivityPayload[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  published.length = 0;
  setAgentActivityPublisher((payload) => published.push(payload));
});

afterEach(() => {
  __resetAgentActivityForTest();
  __resetAgentActivityPublishForTest();
  vi.useRealTimers();
});

describe('agent record', () => {
  it('names an agent from its call and follows its own steps after the launching turn', () => {
    note(
      mainCall({
        id: 'call-1',
        name: 'Agent',
        input: { name: 'explorer', description: 'Explore auth', prompt: 'Find the race' },
      }),
    );
    note(started());
    expect(agent('task-1')).toMatchObject({
      status: 'running',
      name: 'explorer',
      title: 'Explore the auth module',
      role: 'Explore',
      prompt: 'Find the race',
      toolCallId: 'call-1',
      depth: 0,
      tool: null,
    });

    const input = { command: 'cd /x && bun test', description: 'Run the auth tests' };
    note(subagentTools({ id: 't1', name: 'Bash', input }), 2_000);
    expect(agent('task-1')?.tool).toEqual({ name: 'Bash', input, since: 2_000 });
    note(subagentResult('t1'), 3_000);
    expect(agent('task-1')).toMatchObject({
      tool: null,
      lastStep: { name: 'Bash', input },
      lastActivityAt: 3_000,
    });

    // A summary is the CLI describing the agent, not the agent acting.
    note(progress({ summary: 'Checking the session refresh logic' }), 4_000);
    expect(agent('task-1')).toMatchObject({
      summary: { text: 'Checking the session refresh logic', at: 4_000 },
      steps: 3,
      lastActivityAt: 3_000,
    });
  });

  it('keeps an outcome against late frames until a newer run reopens the agent', () => {
    note(started());
    note(notification(), 2_000);
    note(progress({ summary: 'late' }), 3_000);
    expect(agent('task-1')).toMatchObject({
      status: 'done',
      result: 'Found the refresh race in lock.ts',
      endedAt: 2_000,
    });
    expect(agent('task-1')?.summary).toBeUndefined();

    note(started({ run_id: 'r2' }), 4_000);
    expect(agent('task-1')).toMatchObject({ status: 'running', runId: 'r2', startedAt: 4_000 });
    expect(agent('task-1')?.result).toBeUndefined();
  });

  it('files a workflow’s agents under it by agent id, and stops them with it', () => {
    note(
      started({
        task_id: 'weqw5kxv6',
        task_type: 'local_workflow',
        workflow_name: 'two-phases',
        tool_use_id: 'wf-call',
        subagent_type: undefined,
      }),
    );
    note(capturedRunning, 5_000);
    expect(agent('af6b29961230dd51a')).toMatchObject({
      kind: 'workflow-agent',
      parentId: 'weqw5kxv6',
      depth: 1,
      status: 'running',
      title: 'a2',
      phase: { index: 1, title: 'Alpha' },
      lastActivityAt: 1790856248933,
    });
    expect(agent('weqw5kxv6')?.title).toBe('two-phases');

    note(notification({ task_id: 'weqw5kxv6', status: 'stopped' }), 6_000);
    const members = agents().filter((entry) => entry.parentId === 'weqw5kxv6');
    expect(members.map((entry) => entry.status)).toEqual(['stopped', 'stopped']);
  });

  it('keeps one entry per workflow index as a queued agent starts and a stalled one is retried', () => {
    note(workflowStarted());
    const web: SnapshotAgent = {
      index: 2,
      label: 'web',
      state: 'start',
      agentId: 'w1',
      startedAt: 1,
    };
    const orca = (agentId?: string): SnapshotAgent => ({
      index: 1,
      label: 'orca',
      state: 'start',
      agentId,
      startedAt: agentId ? 2 : undefined,
    });
    note(snapshot(orca(), web), 2_000);
    expect(wfMembers().map((entry) => [entry.id, entry.status])).toEqual([
      ['wf#1', 'queued'],
      ['w1', 'running'],
    ]);

    note(snapshot(orca('o1'), web), 3_000);
    queueAgentMessage(CHAT, 'o1', 'Skip the mobile tests');
    noteAgentRequest(CHAT, 'o1', 'perm-1', true);
    note(snapshot(orca('o1'), web), 4_000);
    expect(agent('o1')).toMatchObject({ memberIndex: 1, waitingOnYou: true, unread: [{}] });

    note(snapshot(orca('o2'), web), 5_000);
    expect(wfMembers().map((entry) => [entry.id, entry.status])).toEqual([
      ['o2', 'running'],
      ['w1', 'running'],
    ]);
    expect(agent('o2')?.unread).toEqual([
      expect.objectContaining({ text: 'Skip the mobile tests' }),
    ]);
  });

  it('reads a workflow agent’s answer from its cut-off JSON preview, and only from JSON', () => {
    note(workflowStarted());
    const done = (index: number, resultPreview: string): SnapshotAgent => ({
      index,
      label: `a${index}`,
      state: 'done',
      agentId: `a${index}`,
      startedAt: 1,
      resultPreview,
    });
    note(
      snapshot(
        done(1, '{"ok":true,"summary":"Screenshots: the \\"status\\" line shows a pu'),
        done(2, '{"summary":"Caf\\u00'),
        done(3, '{"files":3}'),
        done(4, '{"summary":"bad \\a escape"}'),
        done(5, 'Found 2 slow selectors.'),
        done(6, '{"folder":"/tmp/answers/QW-238","summary":"Answered 3 of 3"}'),
        done(7, '{"folder":"/tmp/answers/QW-239","status":"ok"}'),
        done(8, '{"summary":"","answer":"Found 2"}'),
        done(9, '{"summary":" ","result":"ok, cut of'),
        done(10, '{"folder":"/tmp","files":[{"summary":"README updated"}]}'),
        done(11, '{"files":[{"summary":"README"}],"answer":"Done, cut of'),
        done(12, '{"folder":"/tmp","files":[{"summary":"nested, cut of'),
        done(13, '{"summary":"Found 4","count":tr'),
        done(14, '{"summary":"ok","x":"bad \\a"}'),
      ),
    );
    expect(wfMembers().map((entry) => entry.result)).toEqual([
      'Screenshots: the "status" line shows a pu',
      'Caf',
      undefined,
      undefined,
      'Found 2 slow selectors.',
      'Answered 3 of 3',
      undefined,
      'Found 2',
      'ok, cut of',
      undefined,
      'Done, cut of',
      undefined,
      'Found 4',
      'ok',
    ]);
  });

  it('lists background commands from the live set, and lets a late outcome replace "ended"', () => {
    note(
      roster(
        { task_id: 'sh-1', task_type: 'local_bash' },
        { task_id: 'dream-1', task_type: 'dream', ambient: true },
      ),
    );
    expect(agents().map((entry) => [entry.id, entry.kind, entry.status])).toEqual([
      ['sh-1', 'command', 'running'],
    ]);

    note(roster(), 2_000);
    expect(agent('sh-1')).toMatchObject({ status: 'ended', endedAt: 2_000 });
    note(notification({ task_id: 'sh-1', run_id: undefined, status: 'failed', summary: 'exit 1' }));
    expect(agent('sh-1')).toMatchObject({ status: 'failed', error: 'exit 1' });
  });

  it('links a command the live set listed first to the tool call its task_started names', () => {
    note(roster({ task_id: 'sh-1', task_type: 'local_bash' }));
    const before = published.length;
    note(
      started({
        task_id: 'sh-1',
        task_type: 'local_bash',
        subagent_type: undefined,
        tool_use_id: 'call-9',
      }),
    );
    expect(agent('sh-1')).toMatchObject({ toolCallId: 'call-9', title: 'run sh-1' });
    expect(published.length).toBeGreaterThan(before);
  });

  it('tracks parallel tools and heartbeats without counting them as activity', () => {
    note(started());
    note(
      subagentTools(
        { id: 'g1', name: 'Grep', input: { pattern: 'refresh' } },
        { id: 'r1', name: 'Read', input: { file_path: 'lock.ts' } },
      ),
      2_000,
    );
    note(subagentResult('r1'), 3_000);
    expect(agent('task-1')?.tool).toMatchObject({ name: 'Grep', input: { pattern: 'refresh' } });

    note(heartbeat({ elapsed_time_seconds: 58 }), 60_000);
    expect(agent('task-1')).toMatchObject({
      tool: { name: 'Grep', since: 2_000, lastBeatAt: 60_000 },
      lastActivityAt: 3_000,
    });

    note(
      heartbeat({
        tool_use_id: 'call-1',
        tool_name: 'Agent',
        parent_tool_use_id: null,
        subagent_retry: {
          agent_id: 'task-1',
          attempt: 2,
          max_retries: 10,
          retry_delay_ms: 1,
          error_status: 529,
          error_category: 'overloaded',
        },
      }),
    );
    expect(agent('task-1')?.retry).toEqual({ attempt: 2, max: 10 });
  });

  it('counts a relay only when the main agent’s SendMessage succeeded', () => {
    note(started({ task_id: 'task-2', tool_use_id: 'call-2' }));
    const send = (id: string) =>
      mainCall({ id, name: 'SendMessage', input: { to: 'task-2', message: 'skip mobile' } });
    note(send('m1'), 7_000);
    note(mainResult('m1', false), 7_500);
    expect(agent('task-2')?.lastRelayAt).toBeUndefined();
    note(send('m2'), 8_000);
    note(mainResult('m2', true), 8_500);
    expect(agent('task-2')?.lastRelayAt).toBe(8_500);
  });

  it('ends live agents when the session goes, hides ignored ones, and caps finished history', () => {
    note(started());
    endAgentActivity(CHAT);
    expect(agent('task-1')?.status).toBe('ended');

    for (let index = 0; index < 60; index += 1) {
      note(started({ task_id: `done-${index}`, tool_use_id: `c-${index}` }));
      note(notification({ task_id: `done-${index}` }));
    }
    note(started({ task_id: 'live', tool_use_id: 'c-live' }));
    expect(agents()).toHaveLength(51);
    expect(agent('live')?.status).toBe('running');

    ignoreAgentActivity(CHAT, new Set(['live']));
    expect(agent('live')).toBeUndefined();
  });

  it('caps finished history by top-level item, dropping a workflow together with its agents', () => {
    note(workflowStarted());
    for (let index = 0; index < 49; index += 1) {
      note(started({ task_id: `done-${index}`, tool_use_id: `c-${index}` }));
      note(notification({ task_id: `done-${index}` }));
    }
    const done: Pick<SnapshotAgent, 'state' | 'startedAt'> = { state: 'done', startedAt: 1 };
    note(
      snapshot(
        { index: 1, label: 'a1', agentId: 'a1', ...done },
        { index: 2, label: 'a2', ...done },
      ),
    );
    note(notification({ task_id: 'wf' }));
    note(started({ task_id: 'live', tool_use_id: 'c-live' }));
    expect(agents()).toHaveLength(53);

    note(notification({ task_id: 'live' }));
    note(started({ task_id: 'next', tool_use_id: 'c-next' }));
    expect(agents()).toHaveLength(51);
    expect(agents().filter((entry) => entry.id === 'wf' || entry.parentId === 'wf')).toEqual([]);
  });

  it('publishes a status change at once, coalesces steps, numbers each change and names the chat', () => {
    setAgentActivityChatResolver((subChatId) => (subChatId === CHAT ? 'chat-1' : null));
    note(started());
    expect(published).toHaveLength(1);
    note(subagentTools({ id: 't1', name: 'Read', input: { file_path: 'a.ts' } }));
    note(subagentTools({ id: 't2', name: 'Read', input: { file_path: 'b.ts' } }));
    expect(published).toHaveLength(1);
    vi.advanceTimersByTime(500);
    expect(published).toHaveLength(2);
    expect(published[1]?.agents[0]?.tool?.input).toEqual({ file_path: 'b.ts' });
    expect(published[1]?.rev).toBeGreaterThan(published[0]?.rev ?? Infinity);
    expect(published[0]?.chatId).toBe('chat-1');
    expect(listAgentActivity()).toEqual([readAgentActivity(CHAT)]);
  });

  it('never throws on malformed frames', () => {
    note(started());
    // Wire data that breaks the SDK's own types, as a misbehaving CLI could send.
    const junk: SDKMessage[] = JSON.parse(
      JSON.stringify([
        { type: 'system', subtype: 'task_progress', task_id: 'task-1', workflow_progress: 'x' },
        { type: 'assistant', parent_tool_use_id: 'call-1', message: { content: 'text' } },
        { type: 'system', subtype: 'background_tasks_changed', tasks: [null, 3, { task_id: 1 }] },
      ]),
    );
    for (const frame of junk) expect(() => note(frame)).not.toThrow();
    expect(agent('task-1')?.status).toBe('running');
  });

  it('queues the user’s message only for a running agent of its own session', () => {
    note(started());
    note(roster({ task_id: 'sh-1', task_type: 'local_bash' }));
    expect(queueAgentMessage(CHAT, 'task-1', 'Skip the mobile tests', 2_000)).toBe(true);
    expect(agent('task-1')?.unread).toEqual([
      { id: expect.any(String), text: 'Skip the mobile tests', at: 2_000 },
    ]);
    expect(published.at(-1)?.agents[0]?.unread).toHaveLength(1);

    expect(queueAgentMessage(CHAT, 'sh-1', 'stop')).toBe(false);
    expect(queueAgentMessage(CHAT, 'missing', 'hi')).toBe(false);
    note(notification());
    expect(queueAgentMessage(CHAT, 'task-1', 'too late')).toBe(false);
  });
});

describe('messages to an agent', () => {
  const postToolUse = (agentId?: string): PostToolUseHookInput => ({
    session_id: 'sess-1',
    transcript_path: '/tmp/t.jsonl',
    cwd: '/repo',
    hook_event_name: 'PostToolUse',
    tool_name: 'Read',
    tool_input: { file_path: 'a.ts' },
    tool_response: 'ok',
    tool_use_id: 't1',
    agent_id: agentId,
  });
  const signal = new AbortController().signal;

  /** The messages a hook's answer hands the agent; none when it hands nothing. */
  function handed(output: Awaited<ReturnType<HookCallback>>): string[] {
    if (!('hookSpecificOutput' in output)) return [];
    const specific = output.hookSpecificOutput;
    const context = specific && 'additionalContext' in specific ? specific.additionalContext : '';
    return agentMessagesIn(context ?? '');
  }

  it('hands a running agent its messages once, after its next step, and never the main agent', async () => {
    note(started());
    queueAgentMessage(CHAT, 'task-1', 'Skip the mobile tests');
    queueAgentMessage(CHAT, 'task-1', 'And use the staging API');
    const hook = agentMessageHook(CHAT);

    expect(await hook(postToolUse(), 't1', { signal })).toEqual({});
    const output = await hook(postToolUse('task-1'), 't1', { signal });
    expect(handed(output)).toEqual(['Skip the mobile tests', 'And use the staging API']);
    expect(agent('task-1')?.unread).toBeUndefined();
    expect(await hook(postToolUse('task-1'), 't2', { signal })).toEqual({});
  });

  it('hands nothing over once the agent’s last call ends its turn, so its message stays unread', async () => {
    note(started());
    queueAgentMessage(CHAT, 'task-1', 'One more thing');
    note(subagentTools({ id: 'h1', name: 'SubagentHandback', input: { report: 'done' } }));
    const output = await agentMessageHook(CHAT)(postToolUse('task-1'), 'h1', { signal });
    expect(output).toEqual({});
    expect(agent('task-1')?.unread).toHaveLength(1);
  });

  it('hands messages over after a failed step too, keeping each hand-over under the size cap', async () => {
    note(started());
    const long = 'x'.repeat(3_000);
    for (let index = 0; index < 4; index += 1) queueAgentMessage(CHAT, 'task-1', long);
    const failed: PostToolUseFailureHookInput = {
      session_id: 'sess-1',
      transcript_path: '/tmp/t.jsonl',
      cwd: '/repo',
      hook_event_name: 'PostToolUseFailure',
      tool_name: 'Bash',
      tool_input: { command: 'bun test' },
      tool_use_id: 't1',
      error: 'exit 1',
      agent_id: 'task-1',
    };
    expect(handed(await agentMessageHook(CHAT)(failed, 't1', { signal }))).toHaveLength(2);
    expect(agent('task-1')?.unread).toHaveLength(2);
  });

  it('reads back only Frink’s own messages from an agent’s hook context', () => {
    expect(agentMessagesIn(formatAgentMessages(['one', 'two']))).toEqual(['one', 'two']);
    expect(agentMessagesIn('search-tool-counter: 3 consecutive grep calls')).toEqual([]);
  });
});

describe('an agent waiting on the user', () => {
  it('is marked while a permission card it asked for is open, and only that agent', () => {
    note(started());
    note(started({ task_id: 'task-2', tool_use_id: 'call-2' }));
    noteAgentRequest(CHAT, 'task-1', 'perm-1', true);
    noteAgentRequest(CHAT, undefined, 'perm-main', true);
    expect(agent('task-1')?.waitingOnYou).toBe(true);
    expect(agent('task-2')?.waitingOnYou).toBeUndefined();
    expect(published.at(-1)?.agents.find((entry) => entry.id === 'task-1')?.waitingOnYou).toBe(
      true,
    );

    noteAgentRequest(CHAT, undefined, 'perm-1', false);
    expect(agent('task-1')?.waitingOnYou).toBeUndefined();
  });

  it('is marked by a card the broker opens inside that agent’s permission check', async () => {
    note(started());
    let answer: (response: PermissionResponse) => void = () => undefined;
    const broker = createPendingPermissionRequestBroker({
      getExecutionSignal: () => undefined,
      onResponse: (callback) => {
        answer = callback;
      },
      sendDismiss: () => undefined,
      sendRequest: () => undefined,
    });
    const card = { chatId: 'chat-1', subChatId: CHAT, requestId: 'perm-9' };
    const asked = runAsAgent('task-1', () =>
      broker.request({ ...card, type: 'bash', path: '/repo', operation: 'bash' }, null),
    );
    expect(agent('task-1')?.waitingOnYou).toBe(true);
    answer({ ...card, approved: true });
    await expect(asked).resolves.toMatchObject({ approved: true });
    expect(agent('task-1')?.waitingOnYou).toBeUndefined();
  });

  it('is marked when its card opened before the record saw the agent start', () => {
    noteAgentRequest(CHAT, 'task-1', 'perm-1', true);
    note(started());
    expect(agent('task-1')?.waitingOnYou).toBe(true);
  });

  it('stops waiting when it finishes', () => {
    note(started());
    noteAgentRequest(CHAT, 'task-1', 'perm-1', true);
    note(notification({ status: 'stopped' }));
    expect(agent('task-1')).toMatchObject({ status: 'stopped' });
    expect(agent('task-1')?.waitingOnYou).toBeUndefined();
  });
});
