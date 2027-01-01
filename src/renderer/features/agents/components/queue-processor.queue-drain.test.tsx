// @vitest-environment happy-dom
/**
 * Multi-item queue drain: after the first queued message completes, `checkAllQueues` must run
 * again (see queue-processor guarded `finally`). Regression tests for stuck "N in queue".
 */
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render } from '@testing-library/react';
import type { ReactElement } from 'react';
import { flushSync } from 'react-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LIMIT_HOLD_RECHECK_MS } from '@/lib/agent-chat/limit-wait/queue-hold';
import { runLiveAtomFamily, runSettlingAtomFamily } from '@/lib/stores/active-transport-registry';
import { createQueueItem, FLOW_DISPATCH_SOURCE } from '../lib/queue-utils';
import { toast } from 'sonner';
import { useMessageQueueStore } from '../stores/message-queue-store';
import { useStreamingStatusStore } from '../stores/streaming-status-store';
import { QUEUE_PROCESS_DELAY_MS, QueueProcessor } from './queue-processor';

const SUB_CHAT_ID = 'sub-chat-queue-drain';
type HoldsInput = { subChatId: string; queuedAt: number };
type QueuedNote = { subChatId: string; text: string; id: string };

const {
  mockAppStoreGet,
  mockAppStoreSet,
  mockAppStoreSub,
  atomListeners,
  mockGetChat,
  mockGetParentChatId,
  mockSendMessage,
  mockArmApprovedPlanState,
  mockUpdateSubChatMode,
  mockHoldsQueued,
  mockNoteQueued,
  mockNoteUnqueued,
  chatRegistrations,
} = vi.hoisted(() => ({
  mockAppStoreGet: vi.fn(),
  mockAppStoreSet: vi.fn(),
  mockAppStoreSub: vi.fn(),
  atomListeners: new Map<unknown, Set<() => void>>(),
  mockGetChat: vi.fn(),
  mockGetParentChatId: vi.fn(() => null),
  mockSendMessage: vi.fn(),
  mockArmApprovedPlanState: vi.fn(),
  mockUpdateSubChatMode: vi.fn(),
  mockHoldsQueued: vi.fn(async (_input: HoldsInput) => false),
  mockNoteQueued: vi.fn(),
  mockNoteUnqueued: vi.fn(),
  chatRegistrations: new Set<(subChatId: string) => void>(),
}));

vi.mock('../../../lib/trpc', () => ({
  trpc: { useUtils: vi.fn(() => mockTrpcUtils) },
}));

const mockTrpcUtils = {
  client: {
    limitWaits: { holdsQueued: { query: (input: HoldsInput) => mockHoldsQueued(input) } },
    socket: {
      noteQueued: { mutate: async (note: QueuedNote) => void mockNoteQueued(note) },
      noteUnqueued: {
        mutate: async (note: Omit<QueuedNote, 'text'>) => void mockNoteUnqueued(note),
      },
    },
  },
  tasks: {
    getById: { setData: vi.fn(), invalidate: vi.fn() },
    listPaginated: { invalidate: vi.fn() },
    listCounts: { invalidate: vi.fn() },
  },
  agents: {
    getAgentChat: { invalidate: vi.fn() },
  },
};

vi.mock('../../../lib/mock-api', () => ({
  api: { useUtils: vi.fn(() => mockApiUtils) },
}));

const mockApiUtils = {
  agents: { getAgentChat: { invalidate: vi.fn() } },
};

vi.mock('../../../lib/analytics', () => ({ trackMessageSent: vi.fn() }));
vi.mock('../../../lib/jotai-store', () => ({
  appStore: { get: mockAppStoreGet, set: mockAppStoreSet, sub: mockAppStoreSub },
}));
vi.mock('sonner', () => ({ toast: { error: vi.fn() } }));
vi.mock('../../sidebar/unified/sidebar-chat-activity', () => ({
  notifySidebarChatActivity: vi.fn(),
}));
vi.mock('../atoms', () => ({
  approvedPlanContextAtomFamily: (id: string) => `approvedPlanContext:${id}`,
  approvedPlanIdsAtomFamily: (id: string) => `approvedPlanIds:${id}`,
  clearLoading: vi.fn(),
  loadingSubChatsAtom: {},
  pendingModeIntentAtomFamily: (id: string) => `pendingModeIntent:${id}`,
  setLoading: vi.fn(),
}));
const SUB_CHAT_MULTI_A = 'sub-multi-a';
const SUB_CHAT_MULTI_B = 'sub-multi-b';

vi.mock('../stores/agent-chat-store', () => ({
  agentChatStore: {
    get: mockGetChat,
    getParentChatId: mockGetParentChatId,
  },
  onChatRegistered: (listener: (subChatId: string) => void) => {
    chatRegistrations.add(listener);
    return () => chatRegistrations.delete(listener);
  },
}));
vi.mock('../stores/sub-chat-store', () => ({
  armApprovedPlanState: mockArmApprovedPlanState,
  useAgentSubChatStore: {
    getState: () => ({
      subChatsById: {},
      updateSubChatMode: mockUpdateSubChatMode,
      updateSubChatTimestamp: vi.fn(),
    }),
  },
}));

function setupDesktopApiMinimal() {
  Object.defineProperty(window, 'desktopApi', {
    configurable: true,
    writable: true,
    value: {
      onSocketExecuteComplete: vi.fn(() => () => {}),
      onSocketTaskSignalPersisted: vi.fn(() => () => {}),
    },
  });
}

function resetStores() {
  useMessageQueueStore.setState({ queues: {} });
  useStreamingStatusStore.setState({ statuses: {} });
}

function renderQueueProcessor(ui: ReactElement = <QueueProcessor />) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

describe('QueueProcessor — multi-item queue drain', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setupDesktopApiMinimal();
    resetStores();
    mockSendMessage.mockReset();
    mockSendMessage.mockResolvedValue(undefined);
    mockAppStoreSet.mockReset();
    const atomValues = new Map<unknown, unknown>();
    mockAppStoreGet.mockReset();
    mockAppStoreGet.mockImplementation((atom: unknown) => {
      if (atomValues.has(atom)) return atomValues.get(atom);
      return String(atom).startsWith('approvedPlanIds:') ? new Set<string>() : undefined;
    });
    atomListeners.clear();
    mockAppStoreSet.mockImplementation((atom: unknown, value: unknown) => {
      atomValues.set(atom, value);
      for (const listener of [...(atomListeners.get(atom) ?? [])]) listener();
    });
    mockAppStoreSub.mockReset();
    mockAppStoreSub.mockImplementation((atom: unknown, listener: () => void) => {
      const listeners = atomListeners.get(atom) ?? new Set<() => void>();
      listeners.add(listener);
      atomListeners.set(atom, listeners);
      return () => listeners.delete(listener);
    });
    mockArmApprovedPlanState.mockReset();
    mockArmApprovedPlanState.mockImplementation((subChatId: string, context: unknown) => {
      mockAppStoreSet(`approvedPlanContext:${subChatId}`, context);
      mockUpdateSubChatMode(subChatId, 'agent');
    });
    mockUpdateSubChatMode.mockReset();
    mockHoldsQueued.mockReset().mockResolvedValue(false);
    mockGetParentChatId.mockReset();
    mockGetParentChatId.mockReturnValue(null);
    chatRegistrations.clear();
    mockGetChat.mockReset();
    mockGetChat.mockImplementation((id: string) =>
      id === SUB_CHAT_ID || id === SUB_CHAT_MULTI_A || id === SUB_CHAT_MULTI_B
        ? { sendMessage: mockSendMessage }
        : undefined,
    );
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    delete (window as { desktopApi?: unknown }).desktopApi;
  });

  it('does not schedule further processing after unmount when sendMessage resolves late', async () => {
    let resolveFirst!: (value: unknown) => void;
    const firstPending = new Promise<unknown>((resolve) => {
      resolveFirst = resolve;
    });
    mockSendMessage.mockImplementation(() => firstPending);

    const itemA = createQueueItem('q-a', 'first');
    const itemB = createQueueItem('q-b', 'second');
    useMessageQueueStore.setState({
      queues: { [SUB_CHAT_ID]: [itemA, itemB] },
    });
    useStreamingStatusStore.getState().setStatus(SUB_CHAT_ID, 'ready');

    const { unmount } = renderQueueProcessor();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(QUEUE_PROCESS_DELAY_MS);
    });
    // First item popped and send in flight; second item still in queue; must stay at 1 send.
    expect(mockSendMessage).toHaveBeenCalledTimes(1);

    flushSync(() => {
      unmount();
    });

    await act(async () => {
      resolveFirst(undefined);
      await Promise.resolve();
    });
    // If activeRef were still true, finally would schedule another debounced run — not yet fired.
    expect(mockSendMessage).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(QUEUE_PROCESS_DELAY_MS * 5);
    });
    expect(mockSendMessage).toHaveBeenCalledTimes(1);
  });

  it('drains an item whose Chat was missing at the dispatch tick, once that Chat registers', async () => {
    // Every other dispatch gate is a store the processor subscribes to, so a transient failure
    // re-fires when the value changes. The Chat is a plain Map: while a pane re-creates it, the
    // tick finds nothing and — without a registration edge — the item waits on an unrelated store
    // write that may never come, leaving a full queue beside a chat that works normally.
    mockGetChat.mockReturnValue(undefined);
    useMessageQueueStore.setState({
      queues: { [SUB_CHAT_ID]: [createQueueItem('q-a', 'first')] },
    });
    useStreamingStatusStore.getState().setStatus(SUB_CHAT_ID, 'ready');

    renderQueueProcessor();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(QUEUE_PROCESS_DELAY_MS);
    });
    expect(mockSendMessage).not.toHaveBeenCalled();

    // The Chat arrives. Nothing else changes — no queue write, no status write, no reconnect.
    mockGetChat.mockImplementation((id: string) =>
      id === SUB_CHAT_ID ? { sendMessage: mockSendMessage } : undefined,
    );
    await act(async () => {
      for (const notify of chatRegistrations) notify(SUB_CHAT_ID);
      await vi.advanceTimersByTimeAsync(QUEUE_PROCESS_DELAY_MS);
    });

    expect(mockSendMessage).toHaveBeenCalledTimes(1);
  });

  describe('while the chat waits for its usage limit', () => {
    let limitWaitsChanged: () => void;

    /** One message queued on a chat main says is held, once the queue has tried to send it. */
    async function heldQueue() {
      Object.assign(window.desktopApi ?? {}, {
        on: (channel: string, listener: () => void) => {
          if (channel === 'limit-waits:changed') limitWaitsChanged = listener;
          return () => {};
        },
      });
      mockHoldsQueued.mockResolvedValue(true);
      const item = createQueueItem('q-a', 'first');
      useMessageQueueStore.setState({ queues: { [SUB_CHAT_ID]: [item] } });
      useStreamingStatusStore.getState().setStatus(SUB_CHAT_ID, 'ready');
      const view = renderQueueProcessor();
      await act(() => vi.advanceTimersByTimeAsync(QUEUE_PROCESS_DELAY_MS));
      expect(mockHoldsQueued).toHaveBeenCalledWith({
        subChatId: SUB_CHAT_ID,
        queuedAt: item.timestamp.getTime(),
      });
      expect(mockSendMessage).not.toHaveBeenCalled();
      expect(useMessageQueueStore.getState().queues[SUB_CHAT_ID]).toHaveLength(1);
      return view;
    }

    it('keeps the queue, then sends as soon as the wait changes to let it go', async () => {
      await heldQueue();
      mockHoldsQueued.mockResolvedValue(false);
      limitWaitsChanged();
      await act(() => vi.advanceTimersByTimeAsync(QUEUE_PROCESS_DELAY_MS));
      expect(mockSendMessage).toHaveBeenCalledTimes(1);
    });

    it('sends within a minute of a reset nothing announces, after a failed look too', async () => {
      await heldQueue();
      mockHoldsQueued.mockRejectedValueOnce(new Error('database is locked'));
      await act(() => vi.advanceTimersByTimeAsync(LIMIT_HOLD_RECHECK_MS + QUEUE_PROCESS_DELAY_MS));
      expect(mockSendMessage).not.toHaveBeenCalled();
      mockHoldsQueued.mockResolvedValue(false);
      await act(() => vi.advanceTimersByTimeAsync(LIMIT_HOLD_RECHECK_MS + QUEUE_PROCESS_DELAY_MS));
      expect(mockSendMessage).toHaveBeenCalledTimes(1);
    });

    it('stops looking once unmounted', async () => {
      const { unmount } = await heldQueue();
      unmount();
      mockHoldsQueued.mockClear();
      await vi.advanceTimersByTimeAsync(LIMIT_HOLD_RECHECK_MS * 2);
      expect(mockHoldsQueued).not.toHaveBeenCalled();
    });
  });

  it('processes two queued items: sendMessage called twice after debounce delays', async () => {
    const itemA = createQueueItem('q-a', 'first');
    const itemB = createQueueItem('q-b', 'second');
    useMessageQueueStore.setState({
      queues: { [SUB_CHAT_ID]: [itemA, itemB] },
    });
    useStreamingStatusStore.getState().setStatus(SUB_CHAT_ID, 'ready');

    renderQueueProcessor();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(QUEUE_PROCESS_DELAY_MS);
    });
    expect(mockSendMessage).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(QUEUE_PROCESS_DELAY_MS);
    });
    expect(mockSendMessage).toHaveBeenCalledTimes(2);
  });

  it('tells main of a typed message while it waits, and sends it as the one it told of', async () => {
    mockNoteQueued.mockClear();
    mockNoteUnqueued.mockClear();
    renderQueueProcessor();
    act(() => {
      useMessageQueueStore
        .getState()
        .addToQueue(SUB_CHAT_ID, createQueueItem('typed', 'No, wait', [], [], [], []));
    });
    expect(mockNoteQueued.mock.calls).toEqual([
      [{ subChatId: SUB_CHAT_ID, text: 'No, wait', id: 'typed' }],
    ]);
    expect(mockNoteUnqueued).not.toHaveBeenCalled();
    expect(mockSendMessage).not.toHaveBeenCalled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(QUEUE_PROCESS_DELAY_MS);
    });
    expect(mockSendMessage).toHaveBeenCalledWith(
      expect.objectContaining({ metadata: { queuedAs: 'typed' } }),
    );
    expect(mockNoteQueued).toHaveBeenCalledTimes(1);
    expect(mockNoteUnqueued.mock.calls).toEqual([[{ subChatId: SUB_CHAT_ID, id: 'typed' }]]);
  });

  it('forwards a flow-dispatch source as message metadata; human items send without a source', async () => {
    // The transport's approve-then-execute flip keys off this metadata — a dropped tag re-flips a
    // later plan node to agent mode; a wrongly-tagged human reply would stop resuming parked plans.
    const flowItem = {
      ...createQueueItem('q-flow', 'flow prompt'),
      source: 'flow-dispatch' as const,
    };
    const humanItem = createQueueItem('q-human', 'human reply');
    useMessageQueueStore.setState({
      queues: { [SUB_CHAT_ID]: [flowItem, humanItem] },
    });
    useStreamingStatusStore.getState().setStatus(SUB_CHAT_ID, 'ready');

    renderQueueProcessor();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(QUEUE_PROCESS_DELAY_MS);
    });
    expect(mockSendMessage).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ metadata: expect.objectContaining({ source: 'flow-dispatch' }) }),
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(QUEUE_PROCESS_DELAY_MS);
    });
    expect(mockSendMessage).toHaveBeenCalledTimes(2);
    expect(mockSendMessage.mock.calls[1][0]).not.toHaveProperty('metadata.source');
  });

  it('does not duplicate send when second item is enqueued while first send is in flight (processingRef)', async () => {
    let resolveFirst!: (value: unknown) => void;
    mockSendMessage.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveFirst = resolve;
        }),
    );

    const item1 = createQueueItem('q-1', 'first');
    useMessageQueueStore.setState({
      queues: { [SUB_CHAT_ID]: [item1] },
    });
    useStreamingStatusStore.getState().setStatus(SUB_CHAT_ID, 'ready');

    renderQueueProcessor();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(QUEUE_PROCESS_DELAY_MS);
    });
    expect(mockSendMessage).toHaveBeenCalledTimes(1);

    const item2 = createQueueItem('q-2', 'second');
    await act(async () => {
      useMessageQueueStore.setState({
        queues: { [SUB_CHAT_ID]: [item2] },
      });
    });
    // While mockSendMessage is still unresolved, nudge status to `ready` so the streaming-status
    // subscription runs again; processingRef should keep this sub-chat skipped so we still expect
    // mockSendMessage toHaveBeenCalledTimes(1) until the in-flight send finishes.
    useStreamingStatusStore.getState().setStatus(SUB_CHAT_ID, 'ready');
    expect(mockSendMessage).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveFirst(undefined);
      await Promise.resolve();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(QUEUE_PROCESS_DELAY_MS);
    });
    expect(mockSendMessage).toHaveBeenCalledTimes(2);
  });

  it('retries after sendMessage rejects: error path still drains via finally + checkAllQueues', async () => {
    mockSendMessage.mockRejectedValueOnce(new Error('send failed')).mockResolvedValue(undefined);

    const item = createQueueItem('q-retry', 'hello');
    useMessageQueueStore.setState({
      queues: { [SUB_CHAT_ID]: [item] },
    });
    useStreamingStatusStore.getState().setStatus(SUB_CHAT_ID, 'ready');

    renderQueueProcessor();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(QUEUE_PROCESS_DELAY_MS);
    });
    expect(mockSendMessage).toHaveBeenCalledTimes(1);
    expect(useMessageQueueStore.getState().queues[SUB_CHAT_ID]?.length).toBe(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(QUEUE_PROCESS_DELAY_MS);
    });
    expect(mockSendMessage).toHaveBeenCalledTimes(2);
    expect(useMessageQueueStore.getState().queues[SUB_CHAT_ID]?.length ?? 0).toBe(0);
  });

  it('arms a recovered approval only for its exact popped item and preserves it across retry', async () => {
    let resolveOlder!: (value: unknown) => void;
    mockSendMessage
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveOlder = resolve;
          }),
      )
      .mockRejectedValueOnce(new Error('plan send failed'))
      .mockResolvedValueOnce(undefined);
    const context = {
      planId: 'plan-recovery',
      planText: 'Approved work',
    };
    useMessageQueueStore.setState({
      queues: { [SUB_CHAT_ID]: [createQueueItem('q-older', 'older')] },
    });
    useStreamingStatusStore.getState().setStatus(SUB_CHAT_ID, 'ready');
    renderQueueProcessor();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(QUEUE_PROCESS_DELAY_MS);
    });
    useMessageQueueStore.getState().prependItem(SUB_CHAT_ID, {
      ...createQueueItem('q-plan', 'Implement the approved plan'),
      approvedPlanContext: context,
    });
    expect(mockSendMessage).toHaveBeenCalledTimes(1);
    expect(mockArmApprovedPlanState).not.toHaveBeenCalled();

    await act(async () => {
      resolveOlder(undefined);
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(QUEUE_PROCESS_DELAY_MS);
    });
    expect(mockSendMessage).toHaveBeenCalledTimes(2);
    expect(mockArmApprovedPlanState).toHaveBeenCalledWith(SUB_CHAT_ID, context);
    expect(mockAppStoreSet).toHaveBeenCalledWith(`pendingModeIntent:${SUB_CHAT_ID}`, 'agent');
    expect(mockUpdateSubChatMode).toHaveBeenCalledWith(SUB_CHAT_ID, 'agent');
    expect(useMessageQueueStore.getState().queues[SUB_CHAT_ID]?.[0]).toMatchObject({
      id: 'q-plan',
      approvedPlanContext: context,
    });
    expect(mockAppStoreSet).toHaveBeenCalledWith(`approvedPlanContext:${SUB_CHAT_ID}`, null);
    expect(mockAppStoreSet).toHaveBeenCalledWith(`pendingModeIntent:${SUB_CHAT_ID}`, null);

    useStreamingStatusStore.getState().setStatus(SUB_CHAT_ID, 'ready');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(QUEUE_PROCESS_DELAY_MS);
    });
    expect(mockSendMessage).toHaveBeenCalledTimes(3);
    expect(useMessageQueueStore.getState().queues[SUB_CHAT_ID] ?? []).toEqual([]);
  });

  it('drains queues for two sub-chats independently (split-view style)', async () => {
    const itemA = createQueueItem('q-ma', 'a');
    const itemB = createQueueItem('q-mb', 'b');
    useMessageQueueStore.setState({
      queues: {
        [SUB_CHAT_MULTI_A]: [itemA],
        [SUB_CHAT_MULTI_B]: [itemB],
      },
    });
    useStreamingStatusStore.getState().setStatus(SUB_CHAT_MULTI_A, 'ready');
    useStreamingStatusStore.getState().setStatus(SUB_CHAT_MULTI_B, 'ready');

    renderQueueProcessor();

    // Both sub-chats schedule debounced runs; the first completion's `finally` can reschedule the
    // other and reset its timer — advance twice so both sends complete.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(QUEUE_PROCESS_DELAY_MS);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(QUEUE_PROCESS_DELAY_MS);
    });
    expect(mockSendMessage).toHaveBeenCalledTimes(2);
  });

  it('holds a queued item while main reports the run live, and drains once it settles', async () => {
    // The status store is never written for a turn this window owns, so the queue keys on main's
    // liveness too: a send on top of a live run makes main abort that run as a duplicate.
    mockAppStoreSet(runLiveAtomFamily(SUB_CHAT_ID), true);
    useMessageQueueStore.setState({
      queues: { [SUB_CHAT_ID]: [createQueueItem('q-a', 'first')] },
    });
    useStreamingStatusStore.getState().setStatus(SUB_CHAT_ID, 'ready');

    renderQueueProcessor();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(QUEUE_PROCESS_DELAY_MS * 3);
    });
    expect(mockSendMessage).not.toHaveBeenCalled();

    // Settle of an observed run (no local transport): the lane flips the flag and writes status.
    mockAppStoreSet(runLiveAtomFamily(SUB_CHAT_ID), false);
    await act(async () => {
      useStreamingStatusStore.getState().setStatus(SUB_CHAT_ID, 'ready');
      await vi.advanceTimersByTimeAsync(QUEUE_PROCESS_DELAY_MS);
    });
    expect(mockSendMessage).toHaveBeenCalledTimes(1);
  });

  it('drains a held flow prompt when main settles a turn this window owns (no status write)', async () => {
    // A locally owned turn: the settle publish flips runLive and never touches the status store,
    // so the flag clearing is the only edge that can release the queued item.
    mockAppStoreSet(runLiveAtomFamily(SUB_CHAT_ID), true);
    useStreamingStatusStore.getState().setStatus(SUB_CHAT_ID, 'ready');
    useMessageQueueStore.setState({
      queues: {
        [SUB_CHAT_ID]: [
          { ...createQueueItem('q-flow', 'next node'), source: FLOW_DISPATCH_SOURCE },
        ],
      },
    });

    renderQueueProcessor();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(QUEUE_PROCESS_DELAY_MS * 3);
    });
    expect(mockSendMessage).not.toHaveBeenCalled();

    await act(async () => {
      mockAppStoreSet(runLiveAtomFamily(SUB_CHAT_ID), false);
      await vi.advanceTimersByTimeAsync(QUEUE_PROCESS_DELAY_MS);
    });
    expect(mockSendMessage).toHaveBeenCalledTimes(1);
    expect(atomListeners.get(runLiveAtomFamily(SUB_CHAT_ID))?.size ?? 0).toBe(0);
  });

  it('keeps one settle watcher per held sub-chat and drops it on unmount', async () => {
    mockAppStoreSet(runLiveAtomFamily(SUB_CHAT_ID), true);
    useStreamingStatusStore.getState().setStatus(SUB_CHAT_ID, 'ready');
    useMessageQueueStore.setState({
      queues: { [SUB_CHAT_ID]: [createQueueItem('q-held', 'held')] },
    });

    const { unmount } = renderQueueProcessor();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(QUEUE_PROCESS_DELAY_MS);
      useStreamingStatusStore.getState().setStatus(SUB_CHAT_ID, 'ready');
      await vi.advanceTimersByTimeAsync(QUEUE_PROCESS_DELAY_MS);
    });
    expect(atomListeners.get(runLiveAtomFamily(SUB_CHAT_ID))?.size).toBe(1);

    unmount();
    expect(atomListeners.get(runLiveAtomFamily(SUB_CHAT_ID))?.size).toBe(0);
    mockAppStoreSet(runLiveAtomFamily(SUB_CHAT_ID), false);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(QUEUE_PROCESS_DELAY_MS * 2);
    });
    expect(mockSendMessage).not.toHaveBeenCalled();
  });

  describe('a turn queued after this window’s stream closed, while main settles it', () => {
    async function queueInSettleTail() {
      mockAppStoreSet(runLiveAtomFamily(SUB_CHAT_ID), true);
      mockAppStoreSet(runSettlingAtomFamily(SUB_CHAT_ID), true);
      useStreamingStatusStore.getState().setStatus(SUB_CHAT_ID, 'ready');
      renderQueueProcessor();
      await act(async () => {
        useMessageQueueStore.getState().addToQueue(SUB_CHAT_ID, createQueueItem('q-t', 'next'));
        await vi.advanceTimersByTimeAsync(QUEUE_PROCESS_DELAY_MS * 2);
      });
      expect(mockSendMessage).not.toHaveBeenCalled(); // never on top of the unsettled run
    }

    async function settle(advanceMs: number) {
      mockAppStoreSet(runLiveAtomFamily(SUB_CHAT_ID), false);
      mockAppStoreSet(runSettlingAtomFamily(SUB_CHAT_ID), false);
      await act(async () => {
        useStreamingStatusStore.getState().setStatus(SUB_CHAT_ID, 'ready');
        await vi.advanceTimersByTimeAsync(advanceMs);
      });
    }

    it('goes out the moment main settles, without the spacing between queued turns', async () => {
      await queueInSettleTail();
      await settle(0);
      expect(mockSendMessage).toHaveBeenCalledTimes(1);
    });

    it('retries a failed send on the normal spacing', async () => {
      mockSendMessage.mockRejectedValueOnce(new Error('send failed'));
      await queueInSettleTail();
      await settle(QUEUE_PROCESS_DELAY_MS - 1);
      expect(mockSendMessage).toHaveBeenCalledTimes(1);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(mockSendMessage).toHaveBeenCalledTimes(2);
    });
  });

  it('keeps the spacing for a turn queued while this window still streamed the run', async () => {
    mockAppStoreSet(runLiveAtomFamily(SUB_CHAT_ID), true);
    useStreamingStatusStore.getState().setStatus(SUB_CHAT_ID, 'streaming');
    renderQueueProcessor();
    useMessageQueueStore.getState().addToQueue(SUB_CHAT_ID, createQueueItem('q-s', 'next'));

    // The stream closes here, then main settles.
    useStreamingStatusStore.getState().setStatus(SUB_CHAT_ID, 'ready');
    mockAppStoreSet(runLiveAtomFamily(SUB_CHAT_ID), false);
    await act(async () => {
      useStreamingStatusStore.getState().setStatus(SUB_CHAT_ID, 'ready');
      await vi.advanceTimersByTimeAsync(QUEUE_PROCESS_DELAY_MS - 1);
    });
    expect(mockSendMessage).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(mockSendMessage).toHaveBeenCalledTimes(1);
  });

  // sc-3666: auto-drain used to send `item.message` raw, silently dropping every structured
  // attachment — a paste-only item went out as an empty turn.
  describe('attachment parity (sc-3666)', () => {
    const textPartOf = (call: unknown[]) =>
      (call[0] as { parts: Array<{ type: string; text?: string }> }).parts.find(
        (p) => p.type === 'text',
      )?.text;

    it('sends quote, diff, code and pasted mentions exactly once, ahead of the message', async () => {
      const item = createQueueItem(
        'q-ctx',
        'do it',
        undefined,
        [{ id: 't', text: 'quoted', sourceMessageId: 'm' }],
        [{ id: 'd', text: 'diff body', filePath: 'a.ts', lineNumber: 2 }],
        [
          {
            id: 'c',
            text: 'code()',
            filePath: '/p/b.ts',
            fileName: 'b.ts',
            language: 'ts',
            startLine: 1,
            endLine: 2,
          },
        ],
        [{ id: 'p', filePath: '/s/pasted/x.txt', filename: 'x.txt', size: 6000, preview: 'brief' }],
      );
      useMessageQueueStore.setState({ queues: { [SUB_CHAT_ID]: [item] } });
      useStreamingStatusStore.getState().setStatus(SUB_CHAT_ID, 'ready');

      renderQueueProcessor();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(QUEUE_PROCESS_DELAY_MS);
      });

      const text = textPartOf(mockSendMessage.mock.calls[0]) ?? '';
      for (const token of [
        '@[quote:',
        '@[diff:',
        '@[code:',
        '@[pasted:6000:brief|/s/pasted/x.txt]',
      ]) {
        expect(text.split(token)).toHaveLength(2);
      }
      expect(text.endsWith(' do it')).toBe(true);
    });

    it('sends a paste-only item as its pasted mention, not an empty turn', async () => {
      const item = createQueueItem('q-paste', '', undefined, undefined, undefined, undefined, [
        { id: 'p', filePath: '/s/pasted/y.txt', filename: 'y.txt', size: 9000, preview: 'req' },
      ]);
      useMessageQueueStore.setState({ queues: { [SUB_CHAT_ID]: [item] } });
      useStreamingStatusStore.getState().setStatus(SUB_CHAT_ID, 'ready');

      renderQueueProcessor();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(QUEUE_PROCESS_DELAY_MS);
      });

      expect(textPartOf(mockSendMessage.mock.calls[0])).toBe('@[pasted:9000:req|/s/pasted/y.txt]');
    });

    it('drops an item with nothing to send (with a toast) and still drains the next one', async () => {
      useMessageQueueStore.setState({
        queues: {
          [SUB_CHAT_ID]: [createQueueItem('q-empty', '   '), createQueueItem('q-b', 'next')],
        },
      });
      useStreamingStatusStore.getState().setStatus(SUB_CHAT_ID, 'ready');

      renderQueueProcessor();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(QUEUE_PROCESS_DELAY_MS * 3);
      });

      expect(mockSendMessage).toHaveBeenCalledTimes(1);
      expect(textPartOf(mockSendMessage.mock.calls[0])).toBe('next');
      expect(vi.mocked(toast.error)).toHaveBeenCalled();
      expect(useMessageQueueStore.getState().queues[SUB_CHAT_ID] ?? []).toHaveLength(0);
    });
  });
});
