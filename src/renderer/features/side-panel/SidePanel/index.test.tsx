// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Tabs } from '@/components/ui/tabs';
import { TooltipProvider } from '@/components/ui/tooltip';
import {
  type ChatPanels,
  chatPanelsAtomFamily,
  terminalDisplayModeAtom,
} from '@/lib/atoms/side-panel-dock';
import {
  agentActivityAtomFamily,
  agentChatIndexAtom,
} from '@/lib/stores/active-transport-registry';
import type { AgentActivity } from '../../../../shared/types/wake-hold/agent-activity';
import { SidePanelTabs } from '../SidePanelTabs';
import { SidePanel } from '.';

// `lib/trpc` wires its ipc client at import time, so the preload bridge must exist first.
vi.hoisted(() => {
  Object.assign(globalThis, {
    electronTRPC: { onMessage: () => () => undefined, sendMessage: () => undefined },
  });
});

const CHAT = 'chat-1';

function AgentsView({ tab }: { tab: string }) {
  return <div data-testid={`${tab}-view`} />;
}

afterEach(() => {
  cleanup();
  localStorage.clear();
});

type Setup = {
  panels: Partial<ChatPanels>;
  withChanges?: boolean;
  cwd?: string | null;
  mode?: 'side-peek' | 'bottom';
  agents?: AgentActivity[];
};

function renderPanel({
  panels,
  withChanges = false,
  cwd = null,
  mode = 'side-peek',
  agents,
}: Setup) {
  const store = createStore();
  store.set(terminalDisplayModeAtom, mode);
  store.set(chatPanelsAtomFamily(CHAT), panels);
  store.set(agentChatIndexAtom, new Map([['sub-1', CHAT]]));
  store.set(agentActivityAtomFamily('sub-1'), agents ?? []);
  render(
    <Provider store={store}>
      <TooltipProvider>
        <SidePanel
          chatId={CHAT}
          changes={withChanges ? <div data-testid="changes-view" /> : null}
          changesCount={4}
          AgentsView={AgentsView}
          cwd={cwd}
        />
      </TooltipProvider>
    </Provider>,
  );
  return store;
}

function tabNames(): string[] {
  return screen.getAllByRole('tab').map((tab) => tab.textContent ?? '');
}

describe('SidePanel tabs', () => {
  it('shows only Browser in a chat with no worktree, folder or agents, even on a stored agent tab', async () => {
    renderPanel({ panels: { open: true, tab: 'workflows' } });
    expect(tabNames()).toEqual(['Browser']);
    expect(await screen.findByText('Open a page')).toBeInTheDocument();
  });

  it('shows a tab per kind of work the chat started, naming only the open one when narrow', () => {
    const entry = (id: string, kind: AgentActivity['kind'], status: AgentActivity['status']) => ({
      id,
      kind,
      status,
      depth: 0,
      title: id,
      startedAt: 0,
      lastActivityAt: Date.now(),
      tool: null,
    });
    renderPanel({
      panels: { open: true, tab: 'workflows' },
      agents: [
        entry('a1', 'agent', 'running'),
        entry('wf', 'workflow', 'running'),
        entry('c1', 'command', 'done'),
      ],
    });
    // The main agent's own command lives on its chat card, so it adds no tab.
    expect(tabNames()).toEqual(['Browser', 'Agents', 'Workflows']);
    expect(screen.getByTestId('workflows-view')).toBeInTheDocument();
    const shedsName = (name: string) =>
      screen.getByText(name).classList.contains('@max-[32rem]/side-panel:sr-only');
    expect(['Agents', 'Workflows'].map(shedsName)).toEqual([true, false]);
  });

  it('drops the Terminal tab while the terminal sits in the bottom drawer', () => {
    renderPanel({ panels: { open: true, tab: 'changes' }, withChanges: true, cwd: '/repo' });
    expect(tabNames()).toEqual(['Browser', 'Changes4', 'Terminal']);

    cleanup();
    renderPanel({
      panels: { open: true, tab: 'changes' },
      withChanges: true,
      cwd: '/repo',
      mode: 'bottom',
    });
    expect(tabNames()).toEqual(['Browser', 'Changes4']);
  });

  it('mounts only the shown tab and remembers the one picked', () => {
    const store = renderPanel({ panels: { open: true, tab: 'changes' }, withChanges: true });
    expect(screen.getByTestId('changes-view')).toBeInTheDocument();
    expect(screen.queryByText('Open a page')).not.toBeInTheDocument();

    fireEvent.mouseDown(screen.getByRole('tab', { name: /Browser/ }), { button: 0 });
    expect(screen.queryByTestId('changes-view')).not.toBeInTheDocument();
    expect(store.get(chatPanelsAtomFamily(CHAT)).tab).toBe('browser');
  });

  it('keeps the asked-for tab when focus lands on another tab', () => {
    const store = renderPanel({ panels: { open: true, tab: 'changes' }, withChanges: true });
    // A narrow pane focuses the panel's first control as it opens, and a window switch refocuses it.
    act(() => screen.getByRole('tab', { name: /Browser/ }).focus());
    expect(store.get(chatPanelsAtomFamily(CHAT)).tab).toBe('changes');
    expect(screen.getByTestId('changes-view')).toBeInTheDocument();
  });

  it('keeps the Browser tab named and lit while an agent drives it', () => {
    render(
      <TooltipProvider>
        <Tabs value="changes">
          <SidePanelTabs
            tabs={['browser', 'changes']}
            activeTab="changes"
            changesCount={0}
            agentDriving
            agentTabs={{}}
            onClose={() => undefined}
          />
        </Tabs>
      </TooltipProvider>,
    );
    expect(screen.getByRole('tab', { name: 'Browser' })).toHaveClass('text-foreground');
    expect(screen.getByText('Browser')).not.toHaveClass('@max-[32rem]/side-panel:sr-only');
  });

  it('closes from the strip and renders nothing while closed', async () => {
    const store = renderPanel({ panels: { open: true, tab: 'browser' } });
    fireEvent.click(screen.getByRole('button', { name: 'Close panel' }));
    expect(store.get(chatPanelsAtomFamily(CHAT)).open).toBe(false);
    await waitFor(() => expect(screen.queryByRole('tablist')).not.toBeInTheDocument());
  });
});
