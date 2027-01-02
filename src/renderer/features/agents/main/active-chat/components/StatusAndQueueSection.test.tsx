// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Chat } from '@ai-sdk/react';
import type { UIMessage } from 'ai';
import { createStore, Provider } from 'jotai';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BOT_PROFILE } from '../../../../../../shared/types/bot';
import { botChatAtom } from '../../../../../lib/bot/bot-chat';
import { wakeHeldAtomFamily } from '../../../../../lib/stores/active-transport-registry';
import { startReading, stopReading } from '../../../../../lib/voice/read-aloud';
import type { SubChatFileChange } from '../../../atoms';
import type { AgentQueueItem } from '../../../lib/queue-utils';
import { agentChatStore } from '../../../stores/agent-chat-store';
import {
  messageAtomFamily,
  perSubChatMainMessageIdsAtomFamily,
} from '../../../stores/message-store';
import { StatusAndQueueSection } from './StatusAndQueueSection';

// SAFETY: the trpc mock below echoes this back as the resolved account type; the union is the set
// the steer allow-list knows, plus undefined for a still-loading query.
const accountType = { current: 'claude-code' as 'claude-code' | 'codex' | undefined };

// The chat of the bot always mounts its answers.
const mutation = { useMutation: () => ({ mutate: () => undefined }) };

vi.mock('../../../../../lib/trpc', () => ({
  trpc: {
    useUtils: () => ({}),
    bot: new Proxy({}, { get: () => mutation }),
    subAgents: { byChat: { useQuery: () => ({ data: undefined }) } },
    claudeCode: {
      getResolvedAccount: {
        useQuery: () => ({ data: { type: accountType.current } }),
      },
    },
  },
}));

vi.mock('../../../ui/agent-queue-indicator', () => ({
  AgentQueueIndicator: ({ steerSupported }: { steerSupported?: boolean }) => (
    <div data-testid="queue-indicator" data-steer-supported={String(steerSupported)} />
  ),
}));

/** Git reports every changed file committed: the section then shows no status card. Switchable so
 *  that state is reachable from a test. */
const allCommitted = { current: false };

vi.mock('../../../../../lib/agent-chat/use-uncommitted-files', () => ({
  useUncommittedFiles: (changedFiles: SubChatFileChange[]) =>
    allCommitted.current ? [] : changedFiles,
}));

vi.mock('../../../ui/sub-chat-status-card', () => ({
  SubChatStatusCard: () => <div data-testid="status-card" />,
}));

const noopAsync = async () => {};

function baseProps() {
  return {
    queue: [] as AgentQueueItem[],
    changedFilesForSubChat: [] as SubChatFileChange[],
    parentChatId: 'chat-1',
    subChatId: 'sub-1',
    isStreaming: false,
    isCompacting: false,
    projectPath: '/p',
    handleRemoveFromQueue: vi.fn(),
    handleSendFromQueue: vi.fn(),
    handleEditFromQueue: vi.fn(),
    handleReorderQueue: vi.fn(),
    editingItemId: null,
    inputHasContent: false,
    handleStop: noopAsync,
  };
}

const changedFile = [
  { filePath: '/p/a.ts', displayPath: 'a.ts', additions: 1, deletions: 0 },
] satisfies SubChatFileChange[];

afterEach(() => {
  cleanup();
  localStorage.clear();
  allCommitted.current = false;
});

describe('StatusAndQueueSection', () => {
  it('contributes no negative margin when queue and changed files are both empty', () => {
    const { container } = render(<StatusAndQueueSection {...baseProps()} />);
    expect(container.querySelector('.-mb-6')).toBeNull();
    expect(container.querySelector('[data-testid]')).toBeNull();
  });

  // The tuck must belong to a card that actually mounted. A status card whose files have all been
  // committed renders nothing, and a -24px pull left behind by it drags the surface below up over
  // the run-status row — hiding the background-wait row's Stop, its only in-app exit.
  it('contributes no negative margin when every changed file is committed', () => {
    allCommitted.current = true;
    const { container } = render(
      <StatusAndQueueSection {...baseProps()} changedFilesForSubChat={changedFile} />,
    );
    expect(container.querySelector('.-mb-6')).toBeNull();
  });

  it('leaves the queue card as the only stacked card when every changed file is committed', () => {
    allCommitted.current = true;
    const queue: AgentQueueItem[] = [
      { id: 'q1', message: 'hello', timestamp: new Date(), status: 'pending' },
    ];
    const { container, getByTestId } = render(
      <StatusAndQueueSection {...baseProps()} queue={queue} changedFilesForSubChat={changedFile} />,
    );
    expect(getByTestId('queue-indicator')).toBeInTheDocument();
    expect(container.querySelectorAll('[data-testid]')).toHaveLength(1);
  });

  // The flag squares the composer surface below (globals.css `composer-slot-surface`).
  it('flags the stack only while a card shows', () => {
    const { container, rerender } = render(<StatusAndQueueSection {...baseProps()} />);
    const stack = container.firstElementChild;
    expect(stack).not.toHaveAttribute('data-stacked-cards');

    rerender(<StatusAndQueueSection {...baseProps()} changedFilesForSubChat={changedFile} />);
    expect(stack).toHaveAttribute('data-stacked-cards');

    allCommitted.current = true;
    rerender(<StatusAndQueueSection {...baseProps()} changedFilesForSubChat={[...changedFile]} />);
    expect(screen.queryByTestId('status-card')).toBeNull();
    expect(stack).not.toHaveAttribute('data-stacked-cards');
  });

  it('renders stack wrapper when queue has items', () => {
    const queue: AgentQueueItem[] = [
      {
        id: 'q1',
        message: 'hello',
        timestamp: new Date(),
        status: 'pending',
      },
    ];
    const { getByTestId } = render(<StatusAndQueueSection {...baseProps()} queue={queue} />);
    expect(getByTestId('queue-indicator')).toBeInTheDocument();
  });

  it('renders status card when only changed files exist', () => {
    const { getByTestId } = render(
      <StatusAndQueueSection {...baseProps()} changedFilesForSubChat={changedFile} />,
    );
    expect(getByTestId('status-card')).toBeInTheDocument();
  });

  it('offers no review of files in the chat of the bot', () => {
    const store = createStore();
    store.set(botChatAtom, { chatId: 'chat-1', profile: BOT_PROFILE });
    const { container } = render(
      <Provider store={store}>
        <StatusAndQueueSection {...baseProps()} changedFilesForSubChat={changedFile} />
      </Provider>,
    );
    expect(screen.queryByTestId('status-card')).toBeNull();
    expect(container.firstElementChild).not.toHaveAttribute('data-stacked-cards');
  });

  it('renders queue indicator and status card when both queue and changed files are present', () => {
    const queue: AgentQueueItem[] = [
      {
        id: 'q1',
        message: 'hello',
        timestamp: new Date(),
        status: 'pending',
      },
    ];
    const { getByTestId } = render(
      <StatusAndQueueSection {...baseProps()} queue={queue} changedFilesForSubChat={changedFile} />,
    );
    expect(getByTestId('queue-indicator')).toBeInTheDocument();
    expect(getByTestId('status-card')).toBeInTheDocument();
  });

  // The queue card's verb depends on this: without it the card advertises "Steer" on a runtime
  // that has no steer channel and every click silently falls back to the queue.
  const queuedItem: AgentQueueItem[] = [
    { id: 'q-steer', message: 'hello', timestamp: new Date(), status: 'pending' },
  ];

  it('reports steer support for a Claude-backed chat', () => {
    accountType.current = 'claude-code';
    render(<StatusAndQueueSection {...baseProps()} queue={queuedItem} />);
    expect(screen.getByTestId('queue-indicator')).toHaveAttribute('data-steer-supported', 'true');
  });

  it('withholds steer support while the runtime is still unknown (allow-list, not deny-list)', () => {
    accountType.current = undefined;
    render(<StatusAndQueueSection {...baseProps()} queue={queuedItem} />);
    expect(screen.getByTestId('queue-indicator')).toHaveAttribute('data-steer-supported', 'false');
  });

  // Any inset leaves transcript showing between a card's side and the surface's top edge.
  it('runs the cards the full width of the surface they sit on', () => {
    render(<StatusAndQueueSection {...baseProps()} queue={queuedItem} />);
    const column = screen.getByTestId('queue-indicator').parentElement;
    expect(column).toHaveClass('w-full', 'max-w-2xl', 'mx-auto');
    expect(column?.className).not.toMatch(/(^|\s)p[xlr]?-/);
  });
});

describe('StatusAndQueueSection read aloud', () => {
  it('stacks the player in the chat being read, and in no other', async () => {
    const { container, rerender } = render(<StatusAndQueueSection {...baseProps()} />);
    // A reply that is only code has nothing to say, which the player reports without an engine.
    const codeOnly = '```\nls\n```';
    await act(async () => startReading({ messageId: 'm1', subChatId: 'sub-1' }, codeOnly));
    expect(screen.getByRole('group', { name: 'Read aloud' })).toBeInTheDocument();
    expect(container.firstElementChild).toHaveAttribute('data-stacked-cards');

    rerender(<StatusAndQueueSection {...baseProps()} subChatId="sub-2" />);
    expect(screen.queryByRole('group', { name: 'Read aloud' })).toBeNull();
    act(stopReading);
  });
});

describe('StatusAndQueueSection goal card', () => {
  function storeWithGoal(): ReturnType<typeof createStore> {
    const store = createStore();
    store.set(messageAtomFamily('g1'), {
      id: 'g1',
      role: 'assistant',
      parts: [{ type: 'data-goal', data: { state: 'active', objective: 'tests pass' } }],
    });
    store.set(perSubChatMainMessageIdsAtomFamily('sub-1'), ['g1']);
    return store;
  }

  it('stacks the goal card and clears the goal through the chat', () => {
    const chat = new Chat<UIMessage>({});
    const sendMessage = vi.spyOn(chat, 'sendMessage').mockResolvedValue(undefined);
    const spy = vi.spyOn(agentChatStore, 'get').mockReturnValue(chat);

    const { container } = render(
      <Provider store={storeWithGoal()}>
        <StatusAndQueueSection {...baseProps()} />
      </Provider>,
    );

    expect(container.firstElementChild).toHaveAttribute('data-stacked-cards');
    fireEvent.click(screen.getByRole('button', { name: 'Clear goal' }));
    expect(sendMessage).toHaveBeenCalledWith({
      role: 'user',
      parts: [{ type: 'text', text: '/goal clear' }],
    });
    spy.mockRestore();
  });

  it('reads the goal as still being worked on while the chat waits on background work', () => {
    const store = storeWithGoal();
    const workflow = { id: 't1', label: 'Workflow', description: 'research', stoppable: true };
    store.set(wakeHeldAtomFamily('sub-1'), { waitingOn: [workflow] });

    render(
      <Provider store={store}>
        <StatusAndQueueSection {...baseProps()} />
      </Provider>,
    );

    expect(screen.getByText('Keeps working until this is true')).toBeInTheDocument();
  });
});
