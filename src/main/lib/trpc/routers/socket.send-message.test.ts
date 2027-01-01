import type { SDKTaskProgressMessage } from '@anthropic-ai/claude-agent-sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pendingToolApprovals } from '../../claude/ask-user-question-approval';
import { createPendingPermissionRequestBroker } from '../../socket/streaming/pending-permission/request';
import {
  __resetAgentActivityForTest,
  noteAgentActivityFrame,
} from '../../socket/agent-activity/record';
import {
  _clearLiveStreamRegistryForTests,
  recordLiveStreamChunk,
  recordLiveStreamStart,
} from '../../socket/streaming/live-stream/registry';
import { onLiveChatEvent, OWNER_WROTE, WAIT_OVER } from '../../socket/streaming/live-stream/events';
import type { Context } from '../index';
import { socketRouter } from './socket';

/** A workflow's progress frame: the CLI adds its agents to the SDK's typed fields. */
type WorkflowProgressFrame = SDKTaskProgressMessage & {
  workflow_progress: Record<string, string | number>[];
};

const { sendMessageMock, listPendingMoveChatRequestsMock } = vi.hoisted(() => ({
  sendMessageMock: vi.fn(),
  listPendingMoveChatRequestsMock: vi.fn((): unknown[] => []),
}));

/** Minimal stub — `socket.ts` only imports these symbols from `../../socket`. */
vi.mock('../../socket', () => ({
  sendMessage: sendMessageMock,
  sendStop: vi.fn(),
}));

// Spread the real module: `socket.ts` also reaches this barrel for the real permission-request
// list (exercised below through the real broker), and a bare object mock would strip that export.
// Only the move-chat side is stubbed — its real implementation is Electron-coupled.
vi.mock('../../socket/streaming/pending-permission', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../socket/streaming/pending-permission')>()),
  listPendingMoveChatRequests: listPendingMoveChatRequestsMock,
}));

function minimalSendMessageInput() {
  return {
    chatId: 'chat-1',
    subChatId: 'sub-1',
    projectId: 'proj-1',
    userMessage: {
      id: 'um-1',
      role: 'user' as const,
      parts: [{ type: 'text', text: 'hi' }],
    },
    mode: 'agent' as const,
  };
}

describe('socketRouter renderer recovery projections', () => {
  const permissionBroker = createPendingPermissionRequestBroker({
    getExecutionSignal: () => undefined,
    onResponse: vi.fn(),
    sendDismiss: vi.fn(),
    sendRequest: vi.fn(),
  });

  afterEach(() => {
    permissionBroker.drain();
    pendingToolApprovals.clear();
    listPendingMoveChatRequestsMock.mockReset().mockReturnValue([]);
  });

  it('returns only the pending permission UI projection', async () => {
    permissionBroker.request({
      chatId: 'chat-1',
      subChatId: 'sub-1',
      requestId: 'permission-1',
      type: 'bash',
      path: 'bun test',
      operation: 'bash',
      reason: 'Approval required',
    });
    const caller = socketRouter.createCaller({ getWindow: () => null } satisfies Context);

    await expect(caller.listPendingPermissionRequests()).resolves.toEqual([
      {
        chatId: 'chat-1',
        subChatId: 'sub-1',
        requestId: 'permission-1',
        type: 'bash',
        path: 'bun test',
        operation: 'bash',
        reason: 'Approval required',
      },
    ]);
  });

  it('returns a pending move-chat wait through the same recovery projection', async () => {
    listPendingMoveChatRequestsMock.mockReturnValue([
      {
        requestId: 'move-1',
        chatId: 'chat-1',
        subChatId: 'sub-1',
        operation: 'move_chat',
        projectId: 'project-2',
        projectName: 'Project two',
        targetChatId: 'chat-1',
        targetSubChatId: 'sub-1',
        projectPath: '/project-two',
        requestedWorktreePath: null,
        targetBranch: 'main',
      },
    ]);
    const caller = socketRouter.createCaller({ getWindow: () => null } satisfies Context);

    await expect(caller.listPendingPermissionRequests()).resolves.toEqual([
      expect.objectContaining({
        requestId: 'move-1',
        operation: 'move_chat',
        projectName: 'Project two',
      }),
    ]);
  });

  // The wiring a reloaded renderer boots from: the query must read the live record, not a copy.
  it('lists each sub-chat’s agents from the live record', async () => {
    __resetAgentActivityForTest();
    const caller = socketRouter.createCaller({ getWindow: () => null } satisfies Context);
    noteAgentActivityFrame('sub-1', {
      type: 'system',
      subtype: 'background_tasks_changed',
      tasks: [{ task_id: 'b1', task_type: 'local_bash', description: 'npm test' }],
      uuid: '00000000-0000-4000-8000-000000000000',
      session_id: 'sess-1',
    });

    const lists = await caller.listAgentActivity();
    expect(lists).toHaveLength(1);
    expect(lists[0]).toMatchObject({
      subChatId: 'sub-1',
      agents: [{ id: 'b1', kind: 'command', status: 'running', title: 'npm test' }],
    });
  });

  it('keeps a step’s input keys as the tool names them', async () => {
    __resetAgentActivityForTest();
    const caller = socketRouter.createCaller({ getWindow: () => null } satisfies Context);
    const frame: Pick<SDKTaskProgressMessage, 'uuid' | 'session_id'> = {
      uuid: '00000000-0000-4000-8000-000000000000',
      session_id: 'sess-1',
    };
    noteAgentActivityFrame('sub-1', {
      ...frame,
      type: 'system',
      subtype: 'task_started',
      task_id: 'wf',
      description: 'review',
      task_type: 'local_workflow',
    });
    const progress: WorkflowProgressFrame = {
      ...frame,
      type: 'system',
      subtype: 'task_progress',
      task_id: 'wf',
      description: 'review',
      usage: { total_tokens: 0, tool_uses: 0, duration_ms: 0 },
      workflow_progress: [
        {
          type: 'workflow_agent',
          index: 0,
          label: 'scan',
          state: 'progress',
          startedAt: 1,
          lastToolName: 'Read',
          lastToolSummary: 'src/a.ts',
        },
      ],
    };
    noteAgentActivityFrame('sub-1', progress);

    const [list] = await caller.listAgentActivity();
    expect(list?.agents).toContainEqual(
      expect.objectContaining({ lastStep: { name: 'Read', input: { file_path: 'src/a.ts' } } }),
    );
  });

  it('augments the live seed with only this sub-chat pending questions', async () => {
    pendingToolApprovals.set('tool-1', {
      subChatId: 'sub-1',
      chatId: 'chat-1',
      questions: [
        {
          question: 'Continue?',
          header: 'Direction',
          multiSelect: false,
          options: [{ label: 'Yes', description: 'Continue the run' }],
        },
      ],
      resolve: () => true,
    });
    pendingToolApprovals.set('tool-other', {
      subChatId: 'sub-other',
      chatId: 'chat-other',
      questions: [
        {
          question: 'Other?',
          header: 'Other',
          multiSelect: false,
          options: [{ label: 'No', description: '' }],
        },
      ],
      resolve: () => true,
    });
    const caller = socketRouter.createCaller({ getWindow: () => null } satisfies Context);

    await expect(caller.listPendingQuestionSubChatIds()).resolves.toEqual(['sub-1', 'sub-other']);

    await expect(caller.getLiveStreamSeed({ subChatId: 'sub-1' })).resolves.toMatchObject({
      pendingQuestions: [
        {
          chatId: 'chat-1',
          subChatId: 'sub-1',
          toolUseId: 'tool-1',
          questions: [{ question: 'Continue?' }],
        },
      ],
    });
  });

  it("hands a chat its running reply with each tool's own input keys", async () => {
    const stream = {
      chatId: 'chat-1',
      subChatId: 'sub-1',
      assistantMessageId: 'assistant-1',
      streamEpoch: 'epoch-1',
    };
    const command = {
      type: 'tool-Bash',
      input: { command: 'bun test', run_in_background: true },
    };
    recordLiveStreamStart(stream);
    recordLiveStreamChunk({
      ...stream,
      messageIndex: 0,
      parts: [command],
      chunk: { type: 'tool-input-available' },
    });
    const caller = socketRouter.createCaller({ getWindow: () => null } satisfies Context);

    const seed = await caller.getLiveStreamSeed({ subChatId: 'sub-1' });
    _clearLiveStreamRegistryForTests();

    expect(seed.streams[0]?.parts).toEqual([command]);
  });
});

describe('socketRouter.sendMessage sourceWebContentsId', () => {
  beforeEach(() => {
    sendMessageMock.mockReset();
  });

  // Exercises the REAL zod input parse: an unlisted key would be stripped in silence (the
  // answeredQuestions-reached-DB-as-{} class), shipping an inert mode binding.
  it('dispatchTaskId survives the input schema and reaches sendMessage', async () => {
    const caller = socketRouter.createCaller({
      getWindow: () => null,
      senderWebContentsId: 7,
    } satisfies Context);

    await caller.sendMessage({ ...minimalSendMessageInput(), dispatchTaskId: 'task-d1' });

    expect(sendMessageMock).toHaveBeenCalledTimes(1);
    expect(sendMessageMock.mock.calls[0]?.[0]).toMatchObject({ dispatchTaskId: 'task-d1' });
  });

  it('a history turn keeps its personAuthored flag through the input schema', async () => {
    const caller = socketRouter.createCaller({ getWindow: () => null } satisfies Context);
    const history = [
      { role: 'user' as const, content: 'see @[file:local:a.ts]', personAuthored: true as const },
      { role: 'user' as const, content: 'Flow step @[file:local:b.ts]' },
    ];

    await caller.sendMessage({ ...minimalSendMessageInput(), history });

    expect(sendMessageMock.mock.calls[0]?.[0].history).toEqual(history);
  });

  it.each(['work-queue', 'flow-dispatch'])(
    'the user message’s %s source stamp survives the input schema and reaches sendMessage',
    async (source) => {
      const caller = socketRouter.createCaller({ getWindow: () => null } satisfies Context);
      const input = minimalSendMessageInput();

      await caller.sendMessage({
        ...input,
        trigger: 'regenerate-message',
        userMessage: { ...input.userMessage, metadata: { source } },
      });

      expect(sendMessageMock.mock.calls[0]?.[0].userMessage.metadata).toEqual({ source });
    },
  );

  it('settings.ultra survives the input schema and reaches sendMessage', async () => {
    const caller = socketRouter.createCaller({ getWindow: () => null } satisfies Context);

    await caller.sendMessage({
      ...minimalSendMessageInput(),
      settings: { effort: 'xhigh', ultra: true },
    });

    expect(sendMessageMock.mock.calls[0]?.[0]).toMatchObject({
      settings: { effort: 'xhigh', ultra: true },
    });
  });

  it('forwards sourceWebContentsId when ctx.senderWebContentsId is an integer', async () => {
    const caller = socketRouter.createCaller({
      getWindow: () => null,
      senderWebContentsId: 7,
    } satisfies Context);

    await caller.sendMessage(minimalSendMessageInput());

    expect(sendMessageMock).toHaveBeenCalledTimes(1);
    const firstPayload = sendMessageMock.mock.calls[0]?.[0];
    expect(firstPayload).toBeDefined();
    expect(firstPayload).toMatchObject({
      ...minimalSendMessageInput(),
      sourceWebContentsId: 7,
    });
  });

  it('omits sourceWebContentsId when ctx.senderWebContentsId is not an integer (fractional)', async () => {
    const caller = socketRouter.createCaller({
      getWindow: () => null,
      senderWebContentsId: 7.5,
    } satisfies Context);

    await caller.sendMessage(minimalSendMessageInput());

    expect(sendMessageMock).toHaveBeenCalledTimes(1);
    const payload = sendMessageMock.mock.calls[0]?.[0] as Record<string, unknown> | undefined;
    expect(payload).toBeDefined();
    expect(payload?.sourceWebContentsId).toBeUndefined();
    expect(payload).toMatchObject(minimalSendMessageInput());
  });

  it('omits sourceWebContentsId when ctx.senderWebContentsId is undefined', async () => {
    const caller = socketRouter.createCaller({
      getWindow: () => null,
    } satisfies Context);

    await caller.sendMessage(minimalSendMessageInput());

    const payload = sendMessageMock.mock.calls[0]?.[0];
    expect(payload).toBeDefined();
    expect(payload).not.toHaveProperty('sourceWebContentsId');
  });
});

/**
 * `messageSchema.metadata` is a STRICT zod object, so any key it does not list is dropped in
 * silence. `answeredQuestions` — the display provenance that renders a picked answer as a card
 * rather than a bare bubble — was one of them, and reached the database as `{}`.
 */
describe('socketRouter.sendMessage answer provenance', () => {
  const answered = [{ label: 'Direction', answer: 'Split it' }];

  beforeEach(() => {
    sendMessageMock.mockReset();
  });

  const send = async (metadata: Record<string, unknown>) => {
    const caller = socketRouter.createCaller({
      getWindow: () => null,
      senderWebContentsId: 1,
    } satisfies Context);
    const input = minimalSendMessageInput();
    await caller.sendMessage({ ...input, userMessage: { ...input.userMessage, metadata } });
    return sendMessageMock.mock.calls[0]?.[0]?.userMessage?.metadata;
  };

  it('carries answeredQuestions through to the socket payload', async () => {
    expect(await send({ answeredQuestions: answered })).toEqual({ answeredQuestions: answered });
  });

  it('still drops a mis-shaped payload rather than persisting a card that cannot render', async () => {
    await expect(send({ answeredQuestions: [{ label: 1, answer: 'x' }] })).rejects.toThrow();
  });
});

describe('what main hears of the owner’s words', () => {
  const heard: unknown[] = [];
  let stop = () => {};
  beforeEach(() => {
    sendMessageMock.mockReset();
    heard.length = 0;
    stop = onLiveChatEvent(({ channel, wrote, id }) => {
      if (channel === OWNER_WROTE || channel === WAIT_OVER) heard.push([channel, id, wrote]);
    });
  });
  afterEach(() => stop());
  const caller = socketRouter.createCaller({ getWindow: () => null } satisfies Context);

  it('comes before the turn they start, which can take a while', async () => {
    sendMessageMock.mockImplementation(async () => {
      expect(heard).toEqual([[OWNER_WROTE, 'um-1', 'hi']]);
    });
    expect(await caller.sendMessage(minimalSendMessageInput())).toEqual({ success: true });
    expect(heard).toHaveLength(1);
  });

  it('ends when that turn could not start', async () => {
    sendMessageMock.mockRejectedValue(new Error('no login'));
    expect(await caller.sendMessage(minimalSendMessageInput())).toMatchObject({ success: false });
    expect(heard).toEqual([
      [OWNER_WROTE, 'um-1', 'hi'],
      [WAIT_OVER, 'um-1', undefined],
    ]);
  });

  it('is nothing when a Flow sends', async () => {
    const input = { ...minimalSendMessageInput(), dispatchTaskId: 'task-1' };
    await caller.sendMessage(input);
    expect(heard).toEqual([]);
  });

  it('ends when they leave the queue', async () => {
    await caller.noteUnqueued({ subChatId: 'sub-1', id: 'q1' });
    expect(heard).toEqual([[WAIT_OVER, 'q1', undefined]]);
  });
});

describe('socketRouter.noteQueued', () => {
  it.each(['No, wait', ''])('tells main what the owner left in the queue: "%s"', async (text) => {
    const heard: unknown[] = [];
    const stop = onLiveChatEvent(({ channel, subChatId, wrote, id }) => {
      if (channel === OWNER_WROTE) heard.push([subChatId, wrote, id]);
    });
    await socketRouter
      .createCaller({} as Context)
      .noteQueued({ subChatId: 'sub-1', text, id: 'q1' });
    stop();
    expect(heard).toEqual([['sub-1', text, 'q1']]);
  });
});
