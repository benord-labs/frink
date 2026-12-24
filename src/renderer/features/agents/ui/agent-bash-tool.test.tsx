// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { AgentActivity } from '../../../../shared/types/wake-hold/agent-activity';
import { revealedCardAtom } from '../../../lib/agent-chat/agents/reveal-card';
import { chatPanelsAtomFamily } from '../../../lib/atoms/side-panel-dock';
import {
  agentActivityAtomFamily,
  agentChatIndexAtom,
  wakeHeldAtomFamily,
} from '../../../lib/stores/active-transport-registry';
import { TooltipProvider } from '../../../components/ui/tooltip';
import type { StatusLine } from '../../../lib/agent-chat/agents/status-line';
import { AgentsStatusLine } from '../AgentsStatusLine';
import type { MessagePart } from '../stores/message-store';
import { useAgentSubChatStore } from '../stores/sub-chat-store';
import { AgentBashTool } from './agent-bash-tool';

type PollOptions = {
  enabled: boolean;
  refetchInterval: (query: { state: { data: unknown } }) => number | false;
};
let pollOptions: PollOptions | undefined;
const commandOutputQuery = vi.fn((_input: unknown) => ({
  data: { runningForMs: 12_000, text: 'Compiling…\nBuilt in 9s' },
}));
const stopOne = vi.fn();
vi.mock('../../../lib/trpc', () => ({
  trpc: {
    socket: {
      stopBackgroundTask: { useMutation: () => ({ mutate: stopOne, isPending: false }) },
      sendStop: { useMutation: () => ({ mutate: vi.fn(), isPending: false }) },
      getCommandOutput: {
        useQuery: (input: unknown, options: PollOptions) => {
          pollOptions = options;
          return commandOutputQuery(input);
        },
      },
    },
  },
}));

const bash = (state: string, output?: unknown) =>
  ({
    type: 'tool-Bash',
    toolCallId: 'item-1',
    state,
    input: { command: 'bun run build' },
    output,
  }) as unknown as MessagePart;

afterEach(() => {
  cleanup();
  commandOutputQuery.mockClear();
});

describe('AgentBashTool', () => {
  it('shows a running command’s live output', () => {
    render(<AgentBashTool part={bash('input-available')} subChatId="sc1" chatStatus="streaming" />);

    expect(commandOutputQuery).toHaveBeenCalledWith({ subChatId: 'sc1', commandId: 'item-1' });
    expect(screen.getByText('Running for 12s')).toBeInTheDocument();
    expect(screen.getByText(/Built in 9s/)).toBeInTheDocument();
  });

  it('stops pulling once the command has its final output', () => {
    render(
      <AgentBashTool
        part={bash('output-available', { output: 'Built in 9s', exitCode: 0 })}
        subChatId="sc1"
        chatStatus="ready"
      />,
    );

    expect(commandOutputQuery).not.toHaveBeenCalled();
  });

  it('requests nothing for a running card scrolled out of view', () => {
    let report: ((entries: { isIntersecting: boolean }[]) => void) | undefined;
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(callback: typeof report) {
          report = callback;
        }
        observe() {}
        disconnect() {}
      },
    );
    render(<AgentBashTool part={bash('input-available')} subChatId="sc1" chatStatus="streaming" />);

    expect(pollOptions?.enabled).toBe(false);
    act(() => report?.([{ isIntersecting: true }]));
    expect(pollOptions?.enabled).toBe(true);
    vi.unstubAllGlobals();
  });

  it('polls only while the command is still running', () => {
    render(<AgentBashTool part={bash('input-available')} subChatId="sc1" chatStatus="streaming" />);
    const interval = (data: unknown) => pollOptions?.refetchInterval({ state: { data } });

    expect(interval({ runningForMs: 1, text: 'tick' })).toBe(1000);
    // Unreadable output is retried at main's own pace, since the file may not exist yet.
    expect(interval({ runningForMs: null, text: null })).toBe(1000);
    expect(interval(null)).toBe(false);
  });

  it('opens a command left running to its live output, and into view, from the line above the composer', () => {
    const { store, scrolled } = background('running');
    renderWithLine(store, <AgentBashTool part={launched} subChatId="sc1" chatStatus="ready" />);
    expect(commandOutputQuery).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Show this command in the chat' }));
    expect(commandOutputQuery).toHaveBeenCalledWith({ subChatId: 'sc1', commandId: 'b1' });
    expect(screen.getByText(/Built in 9s/)).toBeInTheDocument();
    expect(scrolled.mock.contexts[0]).toHaveAttribute('data-part-type', 'tool-Bash');
    // It lives on its card: no side-panel tab opens for it.
    expect(store.get(chatPanelsAtomFamily('chat-1')).open).toBe(false);
  });

  it('scrolls to the card in the chat asked for, not to its copy in a fork beside it', () => {
    const { store, scrolled } = background('running');
    renderWithLine(
      store,
      <>
        <AgentBashTool part={launched} subChatId="fork" chatStatus="ready" />
        <AgentBashTool part={launched} subChatId="sc1" chatStatus="ready" />
      </>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Show this command in the chat' }));

    expect(scrolled).toHaveBeenCalledOnce();
    expect(screen.getAllByText(/Built in 9s/)).toHaveLength(1);
  });

  it('switches to the sub-chat holding the card, which opens once it mounts there', () => {
    const { store, scrolled } = background('running');
    useAgentSubChatStore.getState().setActiveSubChat('sc2');
    const view = renderWithLine(store, null);
    fireEvent.click(screen.getByRole('button', { name: 'Show this command in the chat' }));
    expect(useAgentSubChatStore.getState().activeSubChatId).toBe('sc1');

    view.rerender(
      withLine(store, <AgentBashTool part={launched} subChatId="sc1" chatStatus="ready" />),
    );
    expect(scrolled).toHaveBeenCalled();
    expect(commandOutputQuery).toHaveBeenCalledWith({ subChatId: 'sc1', commandId: 'b1' });
  });

  it('stops just that command from its open output, leaving the rest running', () => {
    const { store } = background('running');
    const item = (id: string) => ({ id, label: 'Command', description: id, stoppable: true });
    store.set(wakeHeldAtomFamily('sc1'), { waitingOn: [item('b1'), item('a1')] });
    renderWithLine(store, <AgentBashTool part={launched} subChatId="sc1" chatStatus="ready" />);
    fireEvent.click(screen.getByRole('button', { name: 'Expand command output' }));

    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(stopOne).toHaveBeenCalledWith({ subChatId: 'sc1', taskId: 'b1' });
  });

  it('never jumps to a card that mounts long after it was asked for', () => {
    const { store, scrolled } = background('running');
    store.set(revealedCardAtom, { anchorId: 'item-1', subChatId: 'sc1', until: Date.now() - 1 });
    renderWithLine(store, <AgentBashTool part={launched} subChatId="sc1" chatStatus="ready" />);

    expect(scrolled).not.toHaveBeenCalled();
    expect(commandOutputQuery).not.toHaveBeenCalled();
  });

  it('says a background command failed, and why, once it has ended', () => {
    const { store } = background('failed', 'exit code 1');
    renderWithLine(store, <AgentBashTool part={launched} subChatId="sc1" chatStatus="ready" />);

    expect(screen.getByText('Command failed: bun')).toBeInTheDocument();
    expect(screen.getByText('Failed: exit code 1')).toHaveClass('text-destructive');
    // Its launch receipt would say it is still running.
    expect(screen.queryByText(/running in background/)).not.toBeInTheDocument();
    expect(commandOutputQuery).not.toHaveBeenCalled();
  });
});

const launched = {
  ...bash('output-available', { output: 'Command running in background with ID: b1' }),
  input: { command: 'bun run build', run_in_background: true },
};

/** A store holding the record of the command `launched` left running, with scrolling recorded and a
 * card's size reported as soon as it is watched. */
function background(status: AgentActivity['status'], error?: string) {
  const store = createStore();
  store.set(agentChatIndexAtom, new Map([['sc1', 'chat-1']]));
  store.set(agentActivityAtomFamily('sc1'), [
    {
      id: 'b1',
      toolCallId: 'item-1',
      depth: 0,
      kind: 'command',
      status,
      error,
      title: 'Build',
      startedAt: 0,
      lastActivityAt: 0,
      tool: null,
    },
  ]);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private readonly report: () => void) {}
      observe() {
        this.report();
      }
      disconnect() {}
    },
  );
  const scrolled = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {});
  onTestFinished(() => {
    scrolled.mockRestore();
    vi.unstubAllGlobals();
  });
  return { store, scrolled };
}

const viewLine: StatusLine = {
  text: 'Build',
  tone: 'muted',
  actions: [{ noun: 'command', label: 'View command', card: 'item-1', subChatId: 'sc1' }],
};

function withLine(store: ReturnType<typeof createStore>, card: ReactNode) {
  return (
    <Provider store={store}>
      <TooltipProvider>
        {card}
        <AgentsStatusLine line={viewLine} chatId="chat-1" />
      </TooltipProvider>
    </Provider>
  );
}

function renderWithLine(store: ReturnType<typeof createStore>, card: ReactNode) {
  return render(withLine(store, card));
}
