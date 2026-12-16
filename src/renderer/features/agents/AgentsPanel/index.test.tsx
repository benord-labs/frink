// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Operation } from '@trpc/client';
import { createStore, Provider } from 'jotai';
import { describe, expect, it, vi } from 'vitest';
import { renderWithTrpc } from '@/lib/test-utils/render-with-trpc';
import { TooltipProvider } from '../../../components/ui/tooltip';
import type { AgentActivity } from '../../../../shared/types/wake-hold/agent-activity';
import type { AgentTranscript } from '../../../../shared/types/wake-hold/agent-transcript';

vi.hoisted(() =>
  Object.assign(globalThis, {
    electronTRPC: { onMessage: () => () => undefined, sendMessage: () => undefined },
  }),
);

const { agentActivityAtomFamily, agentChatIndexAtom, wakeHeldAtomFamily } =
  await import('../../../lib/stores/active-transport-registry');
const { AgentsPanel } = await import('./index');

const START = Date.now() - 7 * 60_000;

const entry = (extra: Partial<AgentActivity>): AgentActivity => ({
  id: 'x',
  depth: 0,
  kind: 'agent',
  status: 'running',
  title: 'x',
  startedAt: START,
  lastActivityAt: Date.now(),
  tool: null,
  ...extra,
});

function storeWith(agents: AgentActivity[]) {
  const store = createStore();
  store.set(agentChatIndexAtom, new Map([['sub-1', 'chat-1']]));
  store.set(agentActivityAtomFamily('sub-1'), agents);
  return store;
}

function renderPanel(agents: AgentActivity[]) {
  render(
    <Provider store={storeWith(agents)}>
      <AgentsPanel chatId="chat-1" />
    </Provider>,
  );
}

/** Answers the open agent's transcript the way main's reader would. */
function renderWithTranscript(agents: AgentActivity[], transcript: AgentTranscript) {
  const answer = async (op: Operation): Promise<AgentTranscript> => {
    if (op.path !== 'socket.getAgentTranscript') throw new Error(`Unexpected: ${op.path}`);
    return transcript;
  };
  renderWithTrpc(
    <Provider store={storeWith(agents)}>
      <AgentsPanel chatId="chat-1" />
    </Provider>,
    answer,
  );
}

describe('AgentsPanel', () => {
  it('shows a workflow’s phase in words and its agents’ steps without the raw shell line', () => {
    renderPanel([
      entry({ id: 'wf', kind: 'workflow', title: 'provider-switch-critique' }),
      entry({
        id: 'm1',
        kind: 'workflow-agent',
        parentId: 'wf',
        depth: 1,
        title: 'critique:product',
        phase: { index: 1, title: 'Critique' },
        lastStep: {
          name: 'Bash',
          input: { command: 'cd /Users/x/.frink/ship-worktree && bun run check' },
        },
      }),
      entry({
        id: 'a1',
        title: 'Fix the flaky login test',
        tool: { name: 'Bash', input: { description: 'Run the auth tests' }, since: Date.now() },
      }),
    ]);
    expect(screen.getByText('2 agents still running.')).toBeInTheDocument();
    expect(screen.getByText('1 agent · 1 working')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Critique · 0 of 1 done' })).toBeInTheDocument();
    expect(screen.getByText('product')).toBeInTheDocument();
    expect(screen.getByText('Running bun run check')).toBeInTheDocument();
    expect(screen.getByText('Run the auth tests')).toBeInTheDocument();
    expect(screen.queryByText(/ship-worktree/)).not.toBeInTheDocument();
  });

  it('folds finished rows past five and says so when there is nothing at all', () => {
    renderPanel(
      Array.from({ length: 7 }, (_, index) =>
        entry({ id: `d${index}`, title: `Task ${index}`, status: 'done', endedAt: START + index }),
      ),
    );
    expect(screen.getByText('Show 2 more')).toBeInTheDocument();

    cleanup();
    renderPanel([]);
    expect(screen.getByText('No agents yet')).toBeInTheDocument();
  });

  it('opens an agent as a chat from its row, and Esc goes back to the list', async () => {
    renderWithTranscript([entry({ id: 'a1', title: 'Fix the flaky login test' })], {
      ok: true,
      truncatedHead: false,
      entries: [
        { kind: 'user', id: 'u1', text: 'Find why the login test flakes' },
        { kind: 'text', id: 'm1', text: 'Looking at the retry logic first.' },
        { kind: 'tool', id: 't1', name: 'Read', input: { file_path: 'src/login.ts' } },
        { kind: 'tool-result', id: 't1', output: 'export function login() {}', isError: false },
        { kind: 'tool', id: 't2', name: 'Bash', input: { description: 'Run the login tests' } },
        { kind: 'text', id: 'm2', text: 'The retry races the token refresh.' },
      ],
    });
    fireEvent.click(screen.getByRole('button', { name: /Fix the flaky login test/ }));

    expect(await screen.findByText('Looking at the retry logic first.')).toBeInTheDocument();
    expect(screen.getByText('Find why the login test flakes')).toBeInTheDocument();
    expect(screen.getByText('The retry races the token refresh.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '2 steps' }));
    fireEvent.click(screen.getByRole('button', { name: /login\.ts/ }));
    expect(screen.getByText('export function login() {}')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Run the login tests/ })).toBeDisabled();

    fireEvent.keyDown(screen.getByRole('button', { name: 'Back to all agents' }), {
      key: 'Escape',
    });
    expect(screen.getByText('1 agent still running.')).toBeInTheDocument();
  });

  it('reads the transcript once more when the open agent finishes, for its last words', async () => {
    let finished = false;
    const answer = async (): Promise<AgentTranscript> => ({
      ok: true,
      truncatedHead: false,
      entries: finished ? [{ kind: 'text', id: 'm9', text: 'The retry races the refresh.' }] : [],
    });
    const store = storeWith([entry({ id: 'a1', title: 'Fix the flaky login test' })]);
    renderWithTrpc(
      <Provider store={store}>
        <AgentsPanel chatId="chat-1" />
      </Provider>,
      answer,
    );
    fireEvent.click(screen.getByRole('button', { name: /Fix the flaky login test/ }));
    await screen.findByText('Its first steps show up here.');

    finished = true;
    act(() =>
      store.set(agentActivityAtomFamily('sub-1'), [
        entry({ id: 'a1', title: 'Fix the flaky login test', status: 'done', endedAt: Date.now() }),
      ]),
    );
    expect(await screen.findByText('The retry races the refresh.')).toBeInTheDocument();
  });

  it('shows a finished agent’s brief and result when its transcript can’t be read', async () => {
    renderWithTranscript(
      [
        entry({
          id: 'a2',
          title: 'Research auth libraries',
          status: 'done',
          endedAt: Date.now(),
          prompt: 'Compare three auth libraries',
          result: 'Recommends the first: it rotates tokens for you.',
        }),
      ],
      { ok: false, reason: 'not-found' },
    );
    fireEvent.click(screen.getByRole('button', { name: /Research auth libraries/ }));

    expect(await screen.findByText('Frink can’t read this agent’s messages.')).toBeInTheDocument();
    expect(screen.getByText('Compare three auth libraries')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Result' })).toHaveTextContent(
      'Recommends the first: it rotates tokens for you.',
    );
  });

  it('sends a running agent a message from its view, which waits until it reads it', async () => {
    const sent: string[] = [];
    const answer = async (op: Operation) => {
      if (op.path === 'socket.getAgentTranscript')
        return { ok: true, truncatedHead: false, entries: [] };
      if (op.path !== 'socket.sendAgentMessage') throw new Error(`Unexpected: ${op.path}`);
      sent.push(JSON.stringify(op.input));
      return { queued: true };
    };
    const store = storeWith([
      entry({
        id: 'a1',
        title: 'Fix the flaky login test',
        unread: [{ id: 'm1', text: 'Use the staging API', at: Date.now() }],
      }),
    ]);
    renderWithTrpc(
      <Provider store={store}>
        <AgentsPanel chatId="chat-1" />
      </Provider>,
      answer,
    );
    fireEvent.click(screen.getByRole('button', { name: /Fix the flaky login test/ }));

    expect(await screen.findByText('Use the staging API')).toBeInTheDocument();
    expect(screen.getByText('It reads this after its current step.')).toBeInTheDocument();
    const box = screen.getByRole('textbox', { name: 'Message Fix the flaky login test' });
    fireEvent.change(box, { target: { value: 'Skip the mobile tests' } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await waitFor(() =>
      expect(sent).toEqual([
        JSON.stringify({ subChatId: 'sub-1', agentId: 'a1', text: 'Skip the mobile tests' }),
      ]),
    );
    await waitFor(() => expect(box).toHaveValue(''));
  });

  it('offers no message box for a finished agent', async () => {
    renderWithTranscript(
      [entry({ id: 'a2', title: 'Research auth libraries', status: 'done', endedAt: Date.now() })],
      { ok: true, truncatedHead: false, entries: [] },
    );
    fireEvent.click(screen.getByRole('button', { name: /Research auth libraries/ }));
    await screen.findByRole('button', { name: 'Back to all agents' });
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('stops one agent between turns, ends the wait for the last one, and offers no Stop mid-turn', async () => {
    const calls: string[] = [];
    const answer = async (op: Operation) => {
      calls.push(`${op.path} ${JSON.stringify(op.input)}`);
      if (op.path === 'socket.getAgentTranscript')
        return { ok: true, truncatedHead: false, entries: [] };
      if (op.path === 'socket.stopBackgroundTask') return { ok: true };
      if (op.path === 'socket.sendStop') return { success: true };
      throw new Error(`Unexpected: ${op.path}`);
    };
    const item = (id: string) => ({ id, label: 'Agent', description: id, stoppable: true });
    const store = storeWith([entry({ id: 'a1', title: 'Fix the flaky login test' })]);
    renderWithTrpc(
      <TooltipProvider>
        <Provider store={store}>
          <AgentsPanel chatId="chat-1" />
        </Provider>
      </TooltipProvider>,
      answer,
    );
    fireEvent.click(screen.getByRole('button', { name: /Fix the flaky login test/ }));
    await screen.findByRole('button', { name: 'Back to all agents' });
    expect(screen.queryByRole('button', { name: /^Stop$/ })).not.toBeInTheDocument();

    act(() => store.set(wakeHeldAtomFamily('sub-1'), { waitingOn: [item('a1'), item('b1')] }));
    fireEvent.click(screen.getByRole('button', { name: /^Stop$/ }));
    await waitFor(() =>
      expect(calls).toContain(
        `socket.stopBackgroundTask ${JSON.stringify({ subChatId: 'sub-1', taskId: 'a1' })}`,
      ),
    );

    act(() => store.set(wakeHeldAtomFamily('sub-1'), { waitingOn: [item('a1')] }));
    fireEvent.click(screen.getByRole('button', { name: /^Stop$/ }));
    await waitFor(() =>
      expect(calls).toContain(
        `socket.sendStop ${JSON.stringify({ chatId: 'chat-1', subChatId: 'sub-1' })}`,
      ),
    );
  });
});
