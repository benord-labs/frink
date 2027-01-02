// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { type ReactNode, useLayoutEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TRIGGER_BUBBLE_MARKER } from '../../../../shared/lib/trigger-bubble-marker';
import { PLAN_APPROVAL_EXECUTION_TRIGGER_TEXT } from '../../../../shared/types/plan';
import { TooltipProvider } from '../../../components/ui/tooltip';
import * as limitWaitHook from '@/lib/agent-chat/limit-wait/use-limit-wait';
import { permissionSubChatIdsAtom } from '@/lib/atoms/permission-sub-chats';
import type { LimitWait } from '../../../../shared/types/limit-wait';
import * as limitWaitLine from '../ui/LimitWaitLine';
import { type IsolatedChatToolRegistry, IsolatedMessageGroup } from './isolated-message-group';

/** Stubbed atoms are keys: strings for the mocked families, symbols for the ones made by `atom`. */
type AtomKey = string | symbol | typeof permissionSubChatIdsAtom;
/** What the stubbed atoms hold: flags, id lists, messages, retry state and handlers. */
type AtomValue = boolean | string[] | object | undefined;
type DerivedRead = (get: (key: AtomKey) => AtomValue) => AtomValue;

// `lib/trpc` wires its ipc client at import time, so the preload bridge must exist first.
vi.hoisted(() => {
  Object.assign(globalThis, {
    electronTRPC: { onMessage: () => () => undefined, sendMessage: () => undefined },
  });
});

// Hoisted: imported modules create derived atoms while the jotai stub is being loaded.
const { atomValues, derivedReads, deferredLogin, login } = vi.hoisted(() => ({
  login: { isRemoved: false },
  atomValues: new Map<AtomKey, AtomValue>(),
  derivedReads: new Map<AtomKey, DerivedRead>(),
  // The recovery a login-switch click hands its mutation, which runs it once the switch lands.
  deferredLogin: { onRetry: () => {} },
}));

vi.mock('jotai', () => ({
  useAtomValue: (atom: AtomKey) => {
    const read = derivedReads.get(atom);
    return read ? read((key) => atomValues.get(key)) : atomValues.get(atom);
  },
  atom: (read: DerivedRead | string[]) => {
    const key = Symbol('atom');
    if (!Array.isArray(read)) derivedReads.set(key, read);
    return key;
  },
  createStore: () => ({ get: () => new Set<string>(), set: () => {} }),
}));

vi.mock('../atoms', () => ({
  showMessageJsonAtom: 'show-message-json',
  pendingChatRetryAtomFamily: (subChatId: string) => `pending-retry:${subChatId}`,
  compactingForSubChatAtomFamily: (subChatId: string) => `compacting:${subChatId}`,
  pendingUserQuestionsAtom: 'pending-questions',
  compactingSubChatsAtom: Symbol('compactingSubChatsAtom'),
}));

vi.mock('../stores/message-store', () => ({
  messageAtomFamily: (messageId: string) => `message:${messageId}`,
  assistantIdsForSubChatMsgAtomFamily: (key: string) => `assistant-ids:${key}`,
  isLastUserMessageForSubChatAtomFamily: (key: string) => `is-last-user:${key}`,
  isFirstUserMessageForSubChatAtomFamily: (key: string) => `is-first-user:${key}`,
  isStreamingForSubChatAtomFamily: (subChatId: string) => `is-streaming:${subChatId}`,
  chatHasGitContextAtomFamily: (subChatId: string) => `has-git-context:${subChatId}`,
  flowRunIncompleteAtomFamily: (subChatId: string) => `flow-run-incomplete:${subChatId}`,
  isRollingBackAtom: 'is-rolling-back',
  rollbackHandlerAtom: 'rollback-handler',
  ORPHAN_ANCHOR_PREFIX: '__orphan_anchor__',
}));

vi.mock('../mentions/render-file-mentions', () => ({
  extractTextMentions: (text: string) => ({ textMentions: [], cleanedText: text }),
  TextMentionBlocks: () => null,
}));

vi.mock('./messages-list', () => ({
  MemoizedAssistantMessages: ({ assistantMsgIds }: { assistantMsgIds: string[] }) => (
    <div data-testid="assistant-messages">{assistantMsgIds.join(',')}</div>
  ),
}));

vi.mock('./active-chat/components/RetryActionButton', () => ({
  RetryActionButton: ({
    label,
    ariaLabel,
    disabled,
    ariaBusy,
    onClick,
  }: {
    label?: string;
    ariaLabel: string;
    disabled?: boolean;
    ariaBusy?: boolean;
    onClick?: () => void;
  }) => (
    <button
      type="button"
      aria-label={ariaLabel}
      aria-busy={ariaBusy || undefined}
      disabled={disabled}
      onClick={onClick}
    >
      {label ?? 'Retry'}
    </button>
  ),
}));

vi.mock('../ui/account-indicator', () => ({
  useIsLoginRemoved: () => login.isRemoved,
  ContinueAfterUsageLimit: ({
    chatId,
    usageLimited,
    onRetry,
  }: {
    chatId: string;
    usageLimited: boolean;
    onRetry: () => void;
  }) => (
    <>
      <button type="button" data-testid="continue-after-usage-limit" onClick={onRetry}>
        {`${chatId}/${usageLimited}`}
      </button>
      <button
        type="button"
        data-testid="switch-login-pending"
        onClick={() => {
          deferredLogin.onRetry = onRetry;
        }}
      />
    </>
  ),
}));

// The row reads its tab's usage-limit wait over tRPC; unless a test says otherwise there is none.
beforeEach(() => {
  vi.spyOn(limitWaitHook, 'useLimitWait').mockReturnValue(null);
});

vi.mock('../ui/message-json-display', () => ({
  MessageJsonDisplay: () => null,
}));

vi.mock('../../../lib/utils', () => ({
  cn: (...classes: Array<string | false | null | undefined>) => classes.filter(Boolean).join(' '),
}));

/** Runs the pending login switch's recovery in its commit, as a mutation settling then would. */
function LandSwitchOnCommit() {
  useLayoutEffect(() => deferredLogin.onRetry());
  return null;
}

const UserBubbleComponent = ({
  textContent,
  action,
}: {
  textContent: string;
  action?: ReactNode;
}) => (
  <div data-testid="user-bubble">
    {action}
    {textContent}
  </div>
);

const toolRegistry: IsolatedChatToolRegistry = {};

type SentMetadata = { source: string; job?: string; subAgent?: Record<string, string> };

function renderGroup(messageText: string, metadata?: SentMetadata) {
  cleanup();
  atomValues.clear();
  atomValues.set('show-message-json', false);
  atomValues.set('message:user-1', {
    id: 'user-1',
    role: 'user',
    parts: [{ type: 'text', text: messageText }],
    metadata,
  });
  atomValues.set('assistant-ids:sub-1:user-1', []);
  atomValues.set('is-last-user:sub-1:user-1', true);
  atomValues.set('is-streaming:sub-1', false);

  render(
    <IsolatedMessageGroup
      userMsgId="user-1"
      subChatId="sub-1"
      chatId="chat-1"
      taskId={null}
      isMobile={false}
      sandboxSetupStatus="ready"
      stickyTopClass=""
      UserBubbleComponent={UserBubbleComponent}
      ToolCallComponent={() => null}
      MessageGroupWrapper={({ children }) => <>{children}</>}
      toolRegistry={toolRegistry}
      showChatRetryControl={false}
      retryInFlight={false}
      onRetryChat={() => {}}
      onCarryOnChat={() => {}}
      chatRetryTooltipText={null}
    />,
  );
}

describe('IsolatedMessageGroup plan-approval masking', () => {
  beforeEach(() => {
    atomValues.clear();
  });

  it('shows a Plan accepted card for the new plan-approval trigger text', () => {
    renderGroup(PLAN_APPROVAL_EXECUTION_TRIGGER_TEXT);
    expect(screen.getByText('Plan accepted')).toBeInTheDocument();
    expect(screen.queryByText(PLAN_APPROVAL_EXECUTION_TRIGGER_TEXT)).not.toBeInTheDocument();
  });

  it('keeps normal user messages visible as-is', () => {
    renderGroup('Please continue implementation');
    expect(screen.getByText('Please continue implementation')).toBeInTheDocument();
    expect(screen.queryByText('Plan accepted')).not.toBeInTheDocument();
  });

  it('does not mask legacy Build plan text', () => {
    renderGroup('Build plan');
    expect(screen.getByText('Build plan')).toBeInTheDocument();
    expect(screen.queryByText('Plan accepted')).not.toBeInTheDocument();
  });
});

describe('IsolatedMessageGroup news of a sub-agent', () => {
  afterEach(cleanup);

  const link = { id: 's1', chatId: 'c1', agent: 'codex', title: 'Clean desk photo' };

  it.each([
    ['done', 'Codex finished: Clean desk photo'],
    ['failed', 'Codex couldn’t finish: Clean desk photo'],
    ['cut_off', 'Codex was cut off: Clean desk photo'],
  ])('shows one line in place of the message when it is %s', (state, line) => {
    renderGroup('Call check_agent.', { source: 'sub-agent', subAgent: { ...link, state } });
    expect(screen.getByText(line)).toBeInTheDocument();
    expect(screen.queryByTestId('user-bubble')).not.toBeInTheDocument();
  });

  it('shows the job an agent gave without the instructions Frink put before it', () => {
    renderGroup('You are a sub-agent in Frink. The job: Put it on a clean desk.', {
      source: 'sub-agent',
      job: 'Put it on a clean desk.',
    });
    expect(screen.getByTestId('user-bubble').textContent).toBe('Put it on a clean desk.');
  });

  it('shows what an agent wrote to its sub-agent as a message', () => {
    renderGroup('Put it on a clean desk.', { source: 'sub-agent' });
    expect(screen.getByTestId('user-bubble')).toHaveTextContent('Put it on a clean desk.');
  });
});

describe('IsolatedMessageGroup orphan anchor rendering', () => {
  beforeEach(() => {
    cleanup();
    atomValues.clear();
  });

  it('renders assistant messages without user bubble for orphan anchor', () => {
    const orphanId = '__orphan_anchor__sub-1';
    atomValues.set('show-message-json', false);
    atomValues.set(`message:${orphanId}`, undefined);
    atomValues.set(`assistant-ids:sub-1:${orphanId}`, ['asst-1', 'asst-2']);
    atomValues.set(`is-last-user:sub-1:${orphanId}`, true);
    atomValues.set('is-streaming:sub-1', false);

    render(
      <IsolatedMessageGroup
        userMsgId={orphanId}
        subChatId="sub-1"
        chatId="chat-1"
        taskId={null}
        isMobile={false}
        sandboxSetupStatus="ready"
        stickyTopClass=""
        UserBubbleComponent={UserBubbleComponent}
        ToolCallComponent={() => null}
        MessageGroupWrapper={({ children }) => <>{children}</>}
        toolRegistry={toolRegistry}
        showChatRetryControl={false}
        retryInFlight={false}
        onRetryChat={() => {}}
        onCarryOnChat={() => {}}
        chatRetryTooltipText={null}
      />,
    );

    expect(screen.getByTestId('assistant-messages')).toBeInTheDocument();
    expect(screen.getByText('asst-1,asst-2')).toBeInTheDocument();
    expect(screen.queryByTestId('user-bubble')).not.toBeInTheDocument();
  });

  it('shows retry affordance for orphan anchor with no assistants when chat retry is enabled', () => {
    const orphanId = '__orphan_anchor__sub-1';
    atomValues.set('show-message-json', false);
    atomValues.set(`message:${orphanId}`, undefined);
    atomValues.set(`assistant-ids:sub-1:${orphanId}`, []);
    atomValues.set(`is-last-user:sub-1:${orphanId}`, true);
    atomValues.set('is-streaming:sub-1', false);

    render(
      <TooltipProvider>
        <IsolatedMessageGroup
          userMsgId={orphanId}
          subChatId="sub-1"
          chatId="chat-1"
          taskId={null}
          isMobile={false}
          sandboxSetupStatus="ready"
          stickyTopClass=""
          UserBubbleComponent={UserBubbleComponent}
          ToolCallComponent={() => null}
          MessageGroupWrapper={({ children }) => <>{children}</>}
          toolRegistry={toolRegistry}
          showChatRetryControl={true}
          retryInFlight={false}
          onRetryChat={() => {}}
          onCarryOnChat={() => {}}
          chatRetryTooltipText={null}
        />
      </TooltipProvider>,
    );

    expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument();
  });

  const ORPHAN_ID = '__orphan_anchor__sub-1';
  // Stable component types, so a rerender updates the group in place instead of remounting it.
  const NoTool = () => null;
  const PassThrough = ({ children }: { children: ReactNode }) => <>{children}</>;

  function seedFailedOrphan(assistantParts: Array<{ type: string; text?: string }> | null) {
    atomValues.set('show-message-json', false);
    atomValues.set(`message:${ORPHAN_ID}`, undefined);
    atomValues.set(`assistant-ids:sub-1:${ORPHAN_ID}`, assistantParts ? ['asst-1'] : []);
    if (assistantParts) {
      atomValues.set('message:asst-1', { id: 'asst-1', role: 'assistant', parts: assistantParts });
    }
    atomValues.set(`is-last-user:sub-1:${ORPHAN_ID}`, true);
    atomValues.set('is-streaming:sub-1', false);
    atomValues.set('pending-retry:sub-1', { errorCategory: 'RATE_LIMIT_SDK' });
  }

  const failedOrphanGroup = (
    onCarryOnChat: (() => void) | null,
    onRetryChat: () => void,
    chatRetryTooltipText: string | null = null,
  ) => (
    <TooltipProvider>
      <IsolatedMessageGroup
        userMsgId={ORPHAN_ID}
        subChatId="sub-1"
        chatId="chat-1"
        taskId={null}
        isMobile={false}
        sandboxSetupStatus="ready"
        stickyTopClass=""
        UserBubbleComponent={UserBubbleComponent}
        ToolCallComponent={NoTool}
        MessageGroupWrapper={PassThrough}
        toolRegistry={toolRegistry}
        showChatRetryControl={true}
        retryInFlight={false}
        onRetryChat={onRetryChat}
        onCarryOnChat={onCarryOnChat}
        chatRetryTooltipText={chatRetryTooltipText}
      />
    </TooltipProvider>
  );

  function renderFailedOrphanGroup(
    assistantParts: Array<{ type: string; text?: string }> | null,
    onCarryOnChat: (() => void) | null,
    onRetryChat: () => void = () => {},
  ) {
    seedFailedOrphan(assistantParts);
    return render(failedOrphanGroup(onCarryOnChat, onRetryChat));
  }

  it('hands the row to the usage-limit line, even with no saved Retry to recover', () => {
    seedFailedOrphan([{ type: 'text', text: "You've hit your limit · resets 3pm" }]);
    atomValues.set('pending-retry:sub-1', undefined);
    // SAFETY: the stubbed line reads nothing of the wait.
    const wait = { state: 'waiting' } as LimitWait;
    vi.spyOn(limitWaitHook, 'useLimitWait').mockReturnValue(wait);
    const line = vi
      .spyOn(limitWaitLine, 'LimitWaitLine')
      .mockImplementation(() => <p>limit wait</p>);
    render(
      failedOrphanGroup(
        () => {},
        () => {},
      ),
    );
    line.mockRestore();
    expect(screen.getByText('limit wait')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /retry/i })).not.toBeInTheDocument();
  });

  it('offers only Continue when the failed turn produced output and a session exists', () => {
    const onContinue = vi.fn();
    renderFailedOrphanGroup([{ type: 'text', text: 'Half done' }], onContinue);

    fireEvent.click(screen.getByRole('button', { name: /continue/i }));
    expect(onContinue).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: /retry/i })).not.toBeInTheDocument();
    expect(screen.getByTestId('continue-after-usage-limit')).toHaveTextContent('chat-1/true');
    // Switching login recovers the same way the row's one button does: it keeps the partial output.
    fireEvent.click(screen.getByTestId('continue-after-usage-limit'));
    expect(onContinue).toHaveBeenCalledTimes(2);
  });

  it('offers only Retry when the send failed before any reply, even with a session', () => {
    const onRetry = vi.fn();
    renderFailedOrphanGroup([{ type: 'step-start' }], () => {}, onRetry);

    fireEvent.click(screen.getByRole('button', { name: /retry/i }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: /continue/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('continue-after-usage-limit'));
    expect(onRetry).toHaveBeenCalledTimes(2);
  });

  it('continues, not retries, when output arrives before a login switch lands', () => {
    const onContinue = vi.fn();
    const onRetry = vi.fn();
    const view = renderFailedOrphanGroup([{ type: 'step-start' }], onContinue, onRetry);
    fireEvent.click(screen.getByTestId('switch-login-pending'));

    seedFailedOrphan([{ type: 'text', text: 'Started' }]);
    // A changed prop stands in for the store update that re-renders past memo(); the switch lands
    // in that same commit, before any of its passive effects run.
    view.rerender(
      <>
        {failedOrphanGroup(onContinue, onRetry, 'refreshed')}
        <LandSwitchOnCommit />
      </>,
    );

    expect(onContinue).toHaveBeenCalledTimes(1);
    expect(onRetry).not.toHaveBeenCalled();
  });

  it('offers only Retry when there is no session to resume, even with output', () => {
    renderFailedOrphanGroup([{ type: 'tool-Bash' }], null);

    expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /continue/i })).not.toBeInTheDocument();
  });

  it('keeps saying why it stopped, and offers no send on a login that is gone', () => {
    const view = renderFailedOrphanGroup([{ type: 'text', text: 'Half done' }], () => {});
    expect(screen.getByRole('status')).toHaveTextContent(
      "The usage limit was reached. What's above is kept.",
    );

    view.unmount();
    login.isRemoved = true;
    renderFailedOrphanGroup(null, () => {});
    login.isRemoved = false;
    expect(screen.getByRole('status')).toHaveTextContent("This chat's login was removed.");
    expect(screen.queryByRole('button', { name: /retry chat/i })).not.toBeInTheDocument();
    expect(screen.getByTestId('continue-after-usage-limit')).toBeInTheDocument();
  });

  it('shows retry as in-flight with Retrying label and disabled when retryInFlight is true', () => {
    const orphanId = '__orphan_anchor__sub-1';
    atomValues.set('show-message-json', false);
    atomValues.set(`message:${orphanId}`, undefined);
    atomValues.set(`assistant-ids:sub-1:${orphanId}`, []);
    atomValues.set(`is-last-user:sub-1:${orphanId}`, true);
    atomValues.set('is-streaming:sub-1', false);

    render(
      <TooltipProvider>
        <IsolatedMessageGroup
          userMsgId={orphanId}
          subChatId="sub-1"
          chatId="chat-1"
          taskId={null}
          isMobile={false}
          sandboxSetupStatus="ready"
          stickyTopClass=""
          UserBubbleComponent={UserBubbleComponent}
          ToolCallComponent={() => null}
          MessageGroupWrapper={({ children }) => <>{children}</>}
          toolRegistry={toolRegistry}
          showChatRetryControl={true}
          retryInFlight={true}
          onRetryChat={() => {}}
          onCarryOnChat={() => {}}
          chatRetryTooltipText={null}
        />
      </TooltipProvider>,
    );

    const btn = screen.getByRole('button', { name: 'Retrying chat send' });
    expect(btn).toHaveTextContent('Retrying...');
    expect(btn).toHaveAttribute('aria-busy', 'true');
    expect(btn).toBeDisabled();
  });

  it('returns null for orphan anchor with no assistant messages', () => {
    const orphanId = '__orphan_anchor__sub-1';
    atomValues.set('show-message-json', false);
    atomValues.set(`message:${orphanId}`, undefined);
    atomValues.set(`assistant-ids:sub-1:${orphanId}`, []);
    atomValues.set(`is-last-user:sub-1:${orphanId}`, true);
    atomValues.set('is-streaming:sub-1', false);

    const { container } = render(
      <IsolatedMessageGroup
        userMsgId={orphanId}
        subChatId="sub-1"
        chatId="chat-1"
        taskId={null}
        isMobile={false}
        sandboxSetupStatus="ready"
        stickyTopClass=""
        UserBubbleComponent={UserBubbleComponent}
        ToolCallComponent={() => null}
        MessageGroupWrapper={({ children }) => <>{children}</>}
        toolRegistry={toolRegistry}
        showChatRetryControl={false}
        retryInFlight={false}
        onRetryChat={() => {}}
        onCarryOnChat={() => {}}
        chatRetryTooltipText={null}
      />,
    );

    expect(container.innerHTML).toBe('');
  });
});

/** The one "Working for …" line under a streaming turn, which replaced the pending planning card. */
/** Marks where a group renders, so a test can tell an empty group from none. */
function GroupWrapper({ children }: { children: React.ReactNode }) {
  return <div data-group>{children}</div>;
}

describe('IsolatedMessageGroup working row', () => {
  beforeEach(() => {
    cleanup();
    atomValues.clear();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function groupElement(userMsgId: string, sandboxSetupStatus: 'cloning' | 'ready' = 'ready') {
    return (
      <IsolatedMessageGroup
        userMsgId={userMsgId}
        subChatId="sub-1"
        chatId="chat-1"
        taskId={null}
        isMobile={false}
        sandboxSetupStatus={sandboxSetupStatus}
        stickyTopClass=""
        UserBubbleComponent={UserBubbleComponent}
        ToolCallComponent={() => null}
        MessageGroupWrapper={GroupWrapper}
        toolRegistry={toolRegistry}
        showChatRetryControl={false}
        retryInFlight={false}
        onRetryChat={() => {}}
        onCarryOnChat={() => {}}
        chatRetryTooltipText={null}
      />
    );
  }

  function renderStreamingGroup(
    userMsgId: string,
    isLastGroup = true,
    sandboxSetupStatus: 'cloning' | 'ready' = 'ready',
  ) {
    atomValues.set('show-message-json', false);
    atomValues.set(`is-last-user:sub-1:${userMsgId}`, isLastGroup);
    atomValues.set('is-streaming:sub-1', true);
    if (!atomValues.has('pending-questions')) atomValues.set('pending-questions', new Map());
    if (!atomValues.has(permissionSubChatIdsAtom)) atomValues.set(permissionSubChatIdsAtom, []);
    return render(groupElement(userMsgId, sandboxSetupStatus));
  }

  function userTurn(text: string, assistantIds: string[]) {
    atomValues.set('message:user-1', {
      id: 'user-1',
      role: 'user',
      parts: [{ type: 'text', text }],
    });
    atomValues.set('assistant-ids:sub-1:user-1', assistantIds);
  }

  it('shows the working row before an orphan anchor has any assistant rows', () => {
    const orphanId = '__orphan_anchor__sub-1';
    atomValues.set(`assistant-ids:sub-1:${orphanId}`, []);
    const { container } = renderStreamingGroup(orphanId);
    expect(container.querySelector('[data-working-row]')).toHaveTextContent('Working…');
  });

  it('renders nothing for a streaming orphan anchor while the sandbox is still being set up', () => {
    const orphanId = '__orphan_anchor__sub-1';
    atomValues.set(`assistant-ids:sub-1:${orphanId}`, []);
    const { container } = renderStreamingGroup(orphanId, true, 'cloning');
    expect(container.querySelector('[data-group]')).toBeNull();
  });

  it('names compaction rather than work while the sub-chat is compacting', () => {
    atomValues.set('compacting:sub-1', true);
    userTurn('Hello', []);
    const { container } = renderStreamingGroup('user-1');
    expect(container.querySelector('[data-working-row]')).toHaveTextContent('Compacting…');
  });

  it('times the turn from when it started streaming, ticking each second', () => {
    vi.useFakeTimers({ now: 1_000_000 });
    userTurn('Hello', ['asst-1']);
    const { container } = renderStreamingGroup('user-1');
    const row = container.querySelector('[data-working-row]');
    expect(row).toHaveTextContent('Working…');

    vi.advanceTimersByTime(64_000);
    expect(row).toHaveTextContent('Working for 1m 4s');
  });

  it('restarts the timer when new work streams in before the finished turn line has cleared', () => {
    vi.useFakeTimers({ now: 1_000_000 });
    userTurn('Hello', ['asst-1']);
    const view = renderStreamingGroup('user-1');
    vi.advanceTimersByTime(64_000);
    atomValues.set('is-streaming:sub-1', false);
    view.rerender(groupElement('user-1'));
    vi.advanceTimersByTime(300);
    atomValues.set('is-streaming:sub-1', true);
    view.rerender(groupElement('user-1'));
    expect(view.container.querySelector('[data-working-row]')).toHaveTextContent('Working…');
  });

  it('says it is waiting for you while a question to you is open', () => {
    atomValues.set('pending-questions', new Map([['toolu-1', { subChatId: 'sub-1' }]]));
    userTurn('Hello', ['asst-1']);
    const { container } = renderStreamingGroup('user-1');
    expect(container.querySelector('[data-working-row]')).toHaveTextContent('Waiting for you');
  });

  it('says it is waiting for you while it asks for a permission', () => {
    atomValues.set(permissionSubChatIdsAtom, ['sub-1']);
    userTurn('Hello', ['asst-1']);
    const { container } = renderStreamingGroup('user-1');
    expect(container.querySelector('[data-working-row]')).toHaveTextContent('Waiting for you');
  });

  it('shows no working row on an earlier turn while a later one streams', () => {
    userTurn('Earlier turn', []);
    const { container } = renderStreamingGroup('user-1', false);
    expect(screen.getByTestId('user-bubble')).toHaveTextContent('Earlier turn');
    expect(container.querySelector('[data-working-row]')).toBeNull();
  });
});

describe('IsolatedMessageGroup rollback affordance', () => {
  beforeEach(() => {
    cleanup();
    atomValues.clear();
  });

  function renderForRollback(messageText: string) {
    atomValues.set('show-message-json', false);
    atomValues.set('message:user-1', {
      id: 'user-1',
      role: 'user',
      parts: [{ type: 'text', text: messageText }],
    });
    atomValues.set('assistant-ids:sub-1:user-1', ['asst-1']);
    atomValues.set('is-last-user:sub-1:user-1', false);
    atomValues.set('is-first-user:sub-1:user-1', false);
    atomValues.set('is-streaming:sub-1', false);
    atomValues.set('has-git-context:sub-1', true);
    atomValues.set('is-rolling-back', false);
    atomValues.set('rollback-handler', vi.fn());

    render(
      <IsolatedMessageGroup
        userMsgId="user-1"
        subChatId="sub-1"
        chatId="chat-1"
        taskId={null}
        isMobile={false}
        sandboxSetupStatus="ready"
        stickyTopClass=""
        UserBubbleComponent={UserBubbleComponent}
        ToolCallComponent={() => null}
        MessageGroupWrapper={({ children }) => <>{children}</>}
        toolRegistry={toolRegistry}
        showChatRetryControl={false}
        retryInFlight={false}
        onRetryChat={() => {}}
        onCarryOnChat={() => {}}
        chatRetryTooltipText={null}
      />,
    );
  }

  it('shows the revert affordance on a normal user message', () => {
    renderForRollback('Please continue implementation');
    expect(screen.getByLabelText('Revert to this message')).toBeInTheDocument();
  });

  it('hides the revert affordance on a trigger-origin message (immutable)', () => {
    renderForRollback(`${TRIGGER_BUBBLE_MARKER}{"uiData":{}}-->\n\nDo the thing`);
    expect(screen.queryByLabelText('Revert to this message')).not.toBeInTheDocument();
  });

  it('shows the revert affordance beside the Plan accepted card', () => {
    renderForRollback(PLAN_APPROVAL_EXECUTION_TRIGGER_TEXT);
    expect(screen.getByLabelText('Revert to this message')).toBeInTheDocument();
    expect(screen.getByText('Plan accepted')).toBeInTheDocument();
  });

  it('keeps the revert affordance on a task-bubble message (user-authored, revertible)', () => {
    renderForRollback('<!--TASK:{"title":"x"}-->\n\nDo the thing');
    expect(screen.getByLabelText('Revert to this message')).toBeInTheDocument();
  });

  it('hides the revert affordance while the chat’s flow run is not yet completed (incl. failed/cancelled)', () => {
    atomValues.set('flow-run-incomplete:sub-1', true);
    renderForRollback('Please continue implementation');
    expect(screen.queryByLabelText('Revert to this message')).not.toBeInTheDocument();
  });
});
