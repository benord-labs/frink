// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { Operation } from '@trpc/client';
import { createStore, Provider } from 'jotai';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithTrpc } from '@/lib/test-utils/render-with-trpc';
import { TooltipProvider } from '../../../components/ui/tooltip';
import type { AgentActivity } from '../../../../shared/types/wake-hold/agent-activity';
import type { AgentTab } from '../../../lib/agent-chat/agents/agent-rows';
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
      <AgentsPanel chatId="chat-1" tab="agents" />
    </Provider>,
  );
}

const emptyTranscript = async (): Promise<AgentTranscript> => ({
  ok: true,
  truncatedHead: false,
  entries: [],
});

/** The panel over a store the test keeps, answering any open agent's transcript as empty. */
function renderStore(store: ReturnType<typeof storeWith>, tab: AgentTab = 'agents') {
  renderWithTrpc(
    <Provider store={store}>
      <AgentsPanel chatId="chat-1" tab={tab} />
    </Provider>,
    emptyTranscript,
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
      <AgentsPanel chatId="chat-1" tab="agents" />
    </Provider>,
    answer,
  );
}

afterEach(() => vi.unstubAllGlobals());

describe('AgentsPanel', () => {
  it('keeps a workflow in its own tab, with its progress in its row and its agents on its page', () => {
    const member = (id: string, command: string) =>
      entry({
        id,
        kind: 'workflow-agent',
        parentId: 'wf',
        depth: 1,
        title: `critique:${id}`,
        phase: { index: 1, title: 'Critique' },
        lastStep: { name: 'Bash', input: { command } },
      });
    renderStore(
      storeWith([
        entry({ id: 'wf', kind: 'workflow', title: 'provider-switch-critique' }),
        member('product', 'cd /Users/x/.frink/ship-worktree && bun run check'),
        member('security', 'cd "/Users/benji/Desktop/Personal and learning/frink-oss/clo'),
        entry({
          id: 'a1',
          title: 'Fix the flaky login test',
          tool: { name: 'Bash', input: { description: 'Run the auth tests' }, since: Date.now() },
        }),
      ]),
      'workflows',
    );
    expect(screen.getByRole('heading', { name: 'Working 1' })).toBeInTheDocument();
    expect(screen.getByText('Critique · 0 of 2 done')).toBeInTheDocument();
    expect(screen.queryByText('Fix the flaky login test')).not.toBeInTheDocument();
    expect(screen.queryByText('product')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /provider-switch-critique/ }));
    expect(screen.getByRole('button', { name: /Critique/, expanded: true })).toBeInTheDocument();
    expect(screen.getByText('Running bun run check')).toBeInTheDocument();
    expect(screen.getByText('Running a command')).toBeInTheDocument();
    expect(screen.queryByText(/ship-worktree|Personal and/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Critique/, expanded: true }));
    expect(screen.queryByText('Running a command')).not.toBeInTheDocument();
  });

  it('leads a workflow’s row with the agent that waits on you, and a helper’s command with its newest output', async () => {
    // happy-dom never reports a row as in view; a command row only asks for output while it is.
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(private readonly report: (entries: { isIntersecting: boolean }[]) => void) {}
        observe() {
          this.report([{ isIntersecting: true }]);
        }
        disconnect() {}
      },
    );
    const store = storeWith([
      entry({ id: 'wf', kind: 'workflow', title: 'review-pr' }),
      entry({
        id: 'security',
        kind: 'workflow-agent',
        parentId: 'wf',
        depth: 1,
        title: 'security',
        waitingOnYou: true,
        phase: { index: 1, title: 'Critique' },
      }),
      entry({ id: 'helper', title: 'Fix the build' }),
      entry({ id: 'c1', kind: 'command', parentId: 'helper', depth: 1, title: 'Watch the log' }),
      entry({ id: 'c2', kind: 'command', title: 'Serve the app' }),
    ]);
    // A chat no earlier test opened an item in, so both tabs show their lists.
    store.set(agentChatIndexAtom, new Map([['sub-1', 'chat-2']]));
    renderWithTrpc(
      <Provider store={store}>
        <AgentsPanel chatId="chat-2" tab="workflows" />
        <AgentsPanel chatId="chat-2" tab="agents" />
      </Provider>,
      async (op) => {
        if (op.path !== 'socket.getCommandOutput') throw new Error(`Unexpected: ${op.path}`);
        return { runningForMs: 60_000, text: 'watching build.log\n0 errors\n' };
      },
    );
    expect(screen.getByText('Needs your OK: security')).toHaveClass('text-warning');
    expect(await screen.findByText('0 errors')).toBeInTheDocument();
    // The main agent's own command lives on its chat card, in no tab.
    expect(screen.queryByText('Serve the app')).not.toBeInTheDocument();
  });

  it('goes back from a workflow’s agent to its workflow, and follows the agent that takes its place', () => {
    const store = storeWith([
      entry({ id: 'pr', kind: 'workflow', title: 'review-pr' }),
      entry({
        id: 'pr#1',
        kind: 'workflow-agent',
        parentId: 'pr',
        depth: 1,
        status: 'queued',
        title: 'orca',
        memberIndex: 1,
      }),
    ]);
    renderStore(store, 'workflows');
    fireEvent.click(screen.getByRole('button', { name: /review-pr/ }));
    fireEvent.click(screen.getByRole('button', { name: /orca/ }));
    expect(screen.getByRole('navigation', { name: 'Breadcrumb' })).toHaveTextContent('review-pr');

    act(() =>
      store.set(agentActivityAtomFamily('sub-1'), [
        entry({ id: 'pr', kind: 'workflow', title: 'review-pr' }),
        entry({
          id: 'agent-9',
          kind: 'workflow-agent',
          parentId: 'pr',
          depth: 1,
          title: 'orca',
          memberIndex: 1,
        }),
      ]),
    );
    expect(screen.getByRole('heading', { name: 'orca' })).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('button', { name: 'Back to review-pr' }), { key: 'Escape' });
    expect(screen.getByRole('heading', { name: 'review-pr' })).toBeInTheDocument();
  });

  it('shows a big phase as a hive whose squares open their agent, folding the quiet ones', () => {
    const route = (i: number) =>
      entry({
        id: `r${i}`,
        kind: 'workflow-agent',
        parentId: 'big',
        depth: 1,
        title: `route-${i}`,
        status: i < 9 ? 'done' : 'running',
        endedAt: i < 9 ? Date.now() : undefined,
        phase: { index: 1, title: 'Audit' },
      });
    const workflow = entry({ id: 'big', kind: 'workflow', title: 'audit-every-route' });
    renderStore(
      storeWith([workflow, ...Array.from({ length: 10 }, (_, i) => route(i))]),
      'workflows',
    );
    fireEvent.click(screen.getByRole('button', { name: /audit-every-route/ }));
    expect(screen.queryByText('route-3')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '+ 9 done' }));
    expect(screen.getByText('route-3')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show fewer' }));
    fireEvent.click(screen.getByRole('button', { name: /^route-3 · done/ }));
    expect(screen.getByRole('heading', { name: 'route-3' })).toBeInTheDocument();
  });

  it('folds done rows past eight, newest first, and folds them back', () => {
    renderPanel(
      Array.from({ length: 10 }, (_, index) =>
        entry({ id: `d${index}`, title: `Task ${index}`, status: 'done', endedAt: START + index }),
      ),
    );
    expect(screen.getByRole('heading', { name: 'Done 10' })).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')[0]).toHaveTextContent('Task 9');
    expect(screen.queryByText('Task 1')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Show 2 more' }));
    expect(screen.getByText('Task 1')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show fewer' }));
    expect(screen.queryByText('Task 1')).not.toBeInTheDocument();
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
    // While it runs, its last line says what it is doing now.
    expect(screen.getByText('Starting', { selector: 'p' })).toBeInTheDocument();
    expect(screen.getByText('The retry races the token refresh.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '2 steps' }));
    fireEvent.click(screen.getByRole('button', { name: /login\.ts/ }));
    expect(screen.getByText('export function login() {}')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Run the login tests/ })).toBeDisabled();

    fireEvent.keyDown(screen.getByRole('button', { name: 'Back to all agents' }), {
      key: 'Escape',
    });
    expect(screen.getByRole('heading', { name: 'Working 1' })).toBeInTheDocument();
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
        <AgentsPanel chatId="chat-1" tab="agents" />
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
    // The header's age says how long it worked; the body never repeats it.
    expect(screen.getByText('7m')).toBeInTheDocument();
    expect(screen.queryByText(/^Worked for/)).not.toBeInTheDocument();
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
        <AgentsPanel chatId="chat-1" tab="agents" />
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
          <AgentsPanel chatId="chat-1" tab="agents" />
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
