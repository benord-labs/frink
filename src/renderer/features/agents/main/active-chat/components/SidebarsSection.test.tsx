// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import type { ComponentProps, ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SidePanelDockHost } from '../../../../../components/SidePanelDock';
import { TooltipProvider } from '../../../../../components/ui/tooltip';
import { chatPanelsAtomFamily, type ChatPanels } from '../../../../../lib/atoms/side-panel-dock';
import { splitViewAtom } from '../../../atoms';
import { SidebarsSection } from './SidebarsSection';

// The panel's browser dot reads `lib/trpc`, which wires its ipc client at import time.
vi.hoisted(() => {
  Object.assign(globalThis, {
    electronTRPC: { onMessage: () => () => undefined, sendMessage: () => undefined },
  });
});

vi.mock('../../../../../features/terminal/terminal-sidebar', () => ({
  TerminalSidebar: ({ cwd }: { cwd: string }) => (
    <div data-cwd={cwd} data-testid="terminal-sidebar" />
  ),
}));

vi.mock('../../../../../components/ui/resizable-sidebar', () => ({
  ResizableSidebar: ({ children, isOpen }: { children: ReactNode; isOpen: boolean }) =>
    isOpen ? <div data-testid="resizable-sidebar">{children}</div> : null,
}));

afterEach(() => {
  cleanup();
  localStorage.clear();
});

function baseProps(): ComponentProps<typeof SidebarsSection> {
  return {
    isActive: true,
    isMobileFullscreen: false,
    diffPanel: null,
    changesCount: 0,
    gitContextPath: null,
    chatId: 'chat-1',
  };
}

const TERMINAL_OPEN: Partial<ChatPanels> = { open: true, tab: 'terminal' };

function renderSection(
  props: Partial<ComponentProps<typeof SidebarsSection>>,
  panels = TERMINAL_OPEN,
) {
  const store = createStore();
  store.set(chatPanelsAtomFamily('chat-1'), panels);
  render(
    <Provider store={store}>
      <TooltipProvider>
        <SidebarsSection {...baseProps()} {...props} />
      </TooltipProvider>
    </Provider>,
  );
}

describe('SidebarsSection git context gating', () => {
  it('renders the terminal tab when gitContextPath exists', () => {
    renderSection({ gitContextPath: '/tmp/owners-web' });

    expect(screen.getByTestId('terminal-sidebar')).toHaveAttribute('data-cwd', '/tmp/owners-web');
  });

  it('does not render the terminal for general or virtual-like context', () => {
    renderSection({ gitContextPath: null });

    expect(screen.queryByTestId('terminal-sidebar')).not.toBeInTheDocument();
  });
});

describe('SidebarsSection diff panel', () => {
  const diffPanel = <div data-testid="diff-panel" />;
  const CHANGES_OPEN: Partial<ChatPanels> = { open: true, tab: 'changes' };

  it('renders the diff panel when the Changes tab is open', () => {
    renderSection({ diffPanel }, CHANGES_OPEN);
    expect(screen.getByTestId('diff-panel')).toBeInTheDocument();
  });

  it('keeps the dock out of mobile fullscreen', () => {
    renderSection({ diffPanel, isMobileFullscreen: true }, CHANGES_OPEN);
    expect(screen.queryByTestId('diff-panel')).not.toBeInTheDocument();
  });
});

describe('SidebarsSection docking', () => {
  function renderWithDock(splitChatIds: string[], dockHidden = false) {
    const store = createStore();
    store.set(splitViewAtom, (prev) => ({ ...prev, chatIds: splitChatIds }));
    store.set(chatPanelsAtomFamily('chat-1'), TERMINAL_OPEN);
    render(
      <Provider store={store}>
        <TooltipProvider>
          <div data-testid="dock">
            <SidePanelDockHost hidden={dockHidden} />
          </div>
          <div data-testid="pane">
            <SidebarsSection {...baseProps()} gitContextPath="/repo" />
          </div>
        </TooltipProvider>
      </Provider>,
    );
  }

  it("moves a single chat's panels into the dock beside the main pane", () => {
    renderWithDock([]);
    expect(within(screen.getByTestId('dock')).getByTestId('terminal-sidebar')).toBeInTheDocument();
  });

  it("keeps a split pane's panels inside the pane", () => {
    renderWithDock(['chat-1', 'chat-2']);
    expect(within(screen.getByTestId('pane')).getByTestId('terminal-sidebar')).toBeInTheDocument();
  });

  it('hides and disables docked panels while Work Queue covers the chat', () => {
    renderWithDock([], true);
    const dock = screen.getByTestId('dock').firstElementChild;
    expect(dock).toHaveAttribute('hidden');
    expect(dock).toHaveAttribute('inert');
    expect(within(screen.getByTestId('dock')).getByTestId('terminal-sidebar')).toBeInTheDocument();
  });
});
