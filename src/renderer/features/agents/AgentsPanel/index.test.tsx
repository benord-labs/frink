// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import { describe, expect, it, vi } from 'vitest';
import type { AgentActivity } from '../../../../shared/types/wake-hold/agent-activity';

vi.hoisted(() =>
  Object.assign(globalThis, {
    electronTRPC: { onMessage: () => () => undefined, sendMessage: () => undefined },
  }),
);

const { agentActivityAtomFamily, agentChatIndexAtom } =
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

function renderPanel(agents: AgentActivity[]) {
  const store = createStore();
  store.set(agentChatIndexAtom, new Map([['sub-1', 'chat-1']]));
  store.set(agentActivityAtomFamily('sub-1'), agents);
  render(
    <Provider store={store}>
      <AgentsPanel chatId="chat-1" />
    </Provider>,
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
});
