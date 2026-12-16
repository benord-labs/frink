// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import {
  type ChatPanels,
  chatPanelsAtomFamily,
  terminalDisplayModeAtom,
} from '@/lib/atoms/side-panel-dock';
import { SidePanel } from '.';

// `lib/trpc` wires its ipc client at import time, so the preload bridge must exist first.
vi.hoisted(() => {
  Object.assign(globalThis, {
    electronTRPC: { onMessage: () => () => undefined, sendMessage: () => undefined },
  });
});

const CHAT = 'chat-1';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

type Setup = {
  panels: Partial<ChatPanels>;
  withChanges?: boolean;
  cwd?: string | null;
  mode?: 'side-peek' | 'bottom';
};

function renderPanel({ panels, withChanges = false, cwd = null, mode = 'side-peek' }: Setup) {
  const store = createStore();
  store.set(terminalDisplayModeAtom, mode);
  store.set(chatPanelsAtomFamily(CHAT), panels);
  render(
    <Provider store={store}>
      <TooltipProvider>
        <SidePanel
          chatId={CHAT}
          changes={withChanges ? <div data-testid="changes-view" /> : null}
          changesCount={4}
          agents={<div data-testid="agents-view" />}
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
  it('shows only Browser and Agents in a chat with no worktree or folder', async () => {
    renderPanel({ panels: { open: true, tab: 'changes' } });
    expect(tabNames()).toEqual(['Browser', 'Agents']);
    expect(await screen.findByText('Open a page')).toBeInTheDocument();
  });

  it('drops the Terminal tab while the terminal sits in the bottom drawer', () => {
    renderPanel({ panels: { open: true, tab: 'changes' }, withChanges: true, cwd: '/repo' });
    expect(tabNames()).toEqual(['Browser', 'Changes4', 'Terminal', 'Agents']);

    cleanup();
    renderPanel({
      panels: { open: true, tab: 'changes' },
      withChanges: true,
      cwd: '/repo',
      mode: 'bottom',
    });
    expect(tabNames()).toEqual(['Browser', 'Changes4', 'Agents']);
  });

  it('mounts only the shown tab and remembers the one picked', () => {
    const store = renderPanel({ panels: { open: true, tab: 'changes' }, withChanges: true });
    expect(screen.getByTestId('changes-view')).toBeInTheDocument();
    expect(screen.queryByText('Open a page')).not.toBeInTheDocument();

    fireEvent.mouseDown(screen.getByRole('tab', { name: /Browser/ }), { button: 0 });
    expect(screen.queryByTestId('changes-view')).not.toBeInTheDocument();
    expect(store.get(chatPanelsAtomFamily(CHAT)).tab).toBe('browser');
  });

  it('closes from the strip and renders nothing while closed', async () => {
    const store = renderPanel({ panels: { open: true, tab: 'browser' } });
    fireEvent.click(screen.getByRole('button', { name: 'Close panel' }));
    expect(store.get(chatPanelsAtomFamily(CHAT)).open).toBe(false);
    await waitFor(() => expect(screen.queryByRole('tablist')).not.toBeInTheDocument());
  });
});
