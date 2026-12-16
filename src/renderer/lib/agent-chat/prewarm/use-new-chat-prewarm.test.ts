// @vitest-environment happy-dom
import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type PrewarmJson = { chatId: string; newChat: { projectId: string | null }; settings: unknown };
type IpcRequest = { operation: { path: string; input: { json: PrewarmJson } } };
/** What the app's tRPC client sends main over IPC. */
const sentToMain = vi.hoisted(() => {
  const sent: IpcRequest[] = [];
  Object.assign(globalThis, {
    electronTRPC: {
      onMessage: () => () => undefined,
      sendMessage: (message: IpcRequest) => sent.push(message),
    },
  });
  return sent;
});
import { buildExecutionSettings } from '../../../../shared/lib/execution-settings';
import { PREWARM_DWELL_MS, PREWARM_FOCUS_THROTTLE_MS } from './use-claude-prewarm';
import { type NewChatComposer, newChatPrewarm, useNewChatPrewarm } from './use-new-chat-prewarm';

const MODEL = 'haiku';
const composer = (overrides: Partial<NewChatComposer> = {}): NewChatComposer => ({
  chatId: 'chat-new',
  subChatId: 'sub-new',
  account: { account: { type: 'claude-code', isAuthenticated: true }, accountResolved: true },
  projectId: 'project-1',
  target: 'unset',
  worktree: false,
  taskAttached: false,
  mode: 'agent',
  modelId: MODEL,
  autoMode: { current: true },
  ...overrides,
});
const signedOut = {
  account: { type: 'claude-code', isAuthenticated: false },
  accountResolved: true,
};

describe('newChatPrewarm', () => {
  it('asks for the chat its composer will create: its ids, project, mode and picked login', () => {
    const picked = { ...composer().account, pickedAccountId: 'acc-2' };

    expect(newChatPrewarm(composer({ account: picked }))).toEqual({
      chatId: 'chat-new',
      subChatId: 'sub-new',
      mode: 'agent',
      modelId: MODEL,
      newChat: { projectId: 'project-1', accountId: 'acc-2' },
    });
    expect(newChatPrewarm(composer({ projectId: null }))?.newChat).toEqual({ projectId: null });
    // A retired model id seeds the chat with the default, as the create does.
    expect(newChatPrewarm(composer({ modelId: 'retired-model' }))?.modelId).toBe('sonnet');
  });

  it.each<[string, Partial<NewChatComposer>]>([
    ['the login is still resolving', { account: { account: null, accountResolved: false } }],
    ['the login is signed out', { account: signedOut }],
    ['the send creates or binds a worktree', { worktree: true }],
    ['the send scaffolds a new project', { projectId: null, target: 'new' }],
    ['a task is attached', { taskAttached: true }],
  ])('asks for nothing while %s', (_, overrides) => {
    expect(newChatPrewarm(composer(overrides))).toBeNull();
  });
});

describe('useNewChatPrewarm', () => {
  const render = (initial: NewChatComposer) =>
    renderHook(({ c }) => useNewChatPrewarm(c), { initialProps: { c: initial } });
  const prewarmsSent = () =>
    sentToMain
      .filter(({ operation }) => operation?.path === 'socket.prewarmClaudeSession')
      .map(({ operation }) => operation.input.json);

  beforeEach(() => {
    vi.useFakeTimers();
    sentToMain.length = 0;
  });
  afterEach(() => vi.useRealTimers());

  it('asks once the composer has stayed open for the dwell, with the settings its send carries', () => {
    const autoMode = { current: true };
    render(composer({ autoMode }));
    autoMode.current = false;
    vi.advanceTimersByTime(PREWARM_DWELL_MS);

    const [input] = prewarmsSent();
    expect(prewarmsSent()).toHaveLength(1);
    expect(input).toMatchObject({ chatId: 'chat-new', newChat: { projectId: 'project-1' } });
    expect(input).not.toHaveProperty('modelId');
    expect(input?.settings).toEqual(
      buildExecutionSettings(
        'claude-code',
        { modelId: MODEL, autoMode: false, codexSpeed: 'standard', thinkingEnabled: true },
        { enableTasks: true },
      ),
    );
  });

  it('asks again on a later editor focus, for a CLI expired or swept since', () => {
    const { result } = render(composer());
    vi.advanceTimersByTime(PREWARM_DWELL_MS + PREWARM_FOCUS_THROTTLE_MS);
    const editor = document.createElement('div');
    editor.setAttribute('data-chat-input', 'true');

    result.current({ target: editor });

    expect(prewarmsSent()).toHaveLength(2);
  });

  it('asks again when the project changes, and never for a composer it cannot serve', () => {
    const { rerender } = render(composer());
    vi.advanceTimersByTime(PREWARM_DWELL_MS);
    rerender({ c: composer({ projectId: 'project-2' }) });
    vi.advanceTimersByTime(PREWARM_DWELL_MS);
    rerender({ c: composer({ worktree: true }) });
    vi.advanceTimersByTime(PREWARM_DWELL_MS * 10);

    expect(prewarmsSent().map((input) => input.newChat.projectId)).toEqual([
      'project-1',
      'project-2',
    ]);
  });
});
