// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderWithTrpc } from '@/lib/test-utils/render-with-trpc';
import type { MobileChatHeader } from '../../../ui/mobile-chat-header';
import { ChatHeader } from './ChatHeader';

// `lib/trpc` wires its ipc client at import time, so the preload bridge must exist first.
vi.hoisted(() => {
  Object.assign(globalThis, {
    electronTRPC: { onMessage: () => () => undefined, sendMessage: () => undefined },
  });
});

vi.mock('@benord-labs/frink-primitives', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@benord-labs/frink-primitives')>()),
  Button: (props: React.ButtonHTMLAttributes<HTMLButtonElement>) => <button {...props} />,
}));

vi.mock('../../../../../components/ui/kbd', () => ({
  Kbd: ({ shortcutId }: { shortcutId: string }) => <kbd data-testid={`kbd-${shortcutId}`} />,
}));

vi.mock('../../../../../components/ui/tooltip', () => ({
  Tooltip: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="tooltip-root">{children}</div>
  ),
  TooltipTrigger: ({ children }: { children: React.ReactNode; asChild?: boolean }) => (
    <div data-testid="tooltip-trigger">{children}</div>
  ),
  TooltipContent: ({ children }: { children: React.ReactNode; side?: string }) => (
    <div data-testid="tooltip-content">{children}</div>
  ),
}));

vi.mock('../../../hooks/use-file-tree-toggle', () => ({
  useFileTreeToggle: () => ({
    fileTreeOpen: false,
    toggleFileTree: vi.fn(),
  }),
}));

vi.mock('../../../components/pane-utility-buttons', () => ({
  PaneUtilityButtons: (props: Record<string, unknown>) => (
    <div data-props={JSON.stringify(props)} data-testid="pane-utility-buttons" />
  ),
}));

vi.mock('../../../ui/account-indicator', () => ({
  AccountIndicator: () => <span data-testid="account-indicator" />,
}));

vi.mock('../../../ui/agents-header-controls', () => ({
  AgentsHeaderControls: () => <span data-testid="agents-header-controls" />,
}));

const mobileHeaderRender = vi.hoisted(() =>
  vi.fn<(props: React.ComponentProps<typeof MobileChatHeader>) => void>(),
);

vi.mock('../../../ui/mobile-chat-header', () => ({
  MobileChatHeader: (props: React.ComponentProps<typeof MobileChatHeader>) => {
    mobileHeaderRender(props);
    return <div data-testid="mobile-chat-header" />;
  },
}));

const baseProps = (): React.ComponentProps<typeof ChatHeader> => ({
  isMobileFullscreen: false,
  isSidebarOpen: false,
  onToggleSidebar: vi.fn(),
  splitPaneIndex: undefined,
  hasAnyUnseenChanges: false,
  chatId: 'chat-1',
  gitContextPath: null,
  canOpenDiff: false,
  diffStats: { isLoading: false, hasChanges: false },
  isArchived: false,
  taskId: null,
  isTemporary: false,
  onBackToChats: vi.fn(),
  onOpenDiff: vi.fn(),
  onOpenTerminal: vi.fn(),
  handleRestoreWorkspace: vi.fn(),
  restoreWorkspaceMutationIsPending: false,
});

beforeEach(() => {
  mobileHeaderRender.mockClear();
});

afterEach(() => {
  cleanup();
});

/** `isBot`: what `chats.get` says of the chat. */
const render = (ui: React.ReactElement, isBot = false) =>
  renderWithTrpc(ui, async () => ({ isBot, name: 'Refactor auth' }));

function parsePaneUtilityProps(container: HTMLElement) {
  const el = container.querySelector('[data-testid="pane-utility-buttons"]');
  if (!el) return null;
  const raw = el.getAttribute('data-props');
  if (!raw) return null;
  // SAFETY: the mock above serialises PaneUtilityButtons' props, whose function props JSON drops.
  return JSON.parse(raw) as Record<string, string | boolean>;
}

describe('ChatHeader', () => {
  it('shows a task badge when chat is task-linked', () => {
    const { getByText } = render(<ChatHeader {...baseProps()} taskId="task-1" />);
    expect(getByText('Task')).toBeInTheDocument();
    // Its word yields to an icon square in a tight header but stays readable to screen readers.
    expect(getByText('Task')).toHaveClass('@max-[26rem]/pane-header:sr-only');
    expect(getByText('Task').parentElement).toHaveAttribute('title', 'Work Queue task');
  });

  it('says a temporary chat is one', () => {
    const { getByText } = render(<ChatHeader {...baseProps()} isTemporary />);
    expect(getByText('Temporary')).toBeInTheDocument();
  });

  // Electron drag regions never deliver mouse events to the DOM, so a click on an inactive pane's
  // header gap would otherwise never reach SplitPane's activate handler.
  it.each([
    ['the single-pane header', undefined, true],
    ['the active split pane', 0, true],
    ['an inactive split pane', 1, false],
  ])('makes the header gap a window drag region only for %s', (_, splitPaneIndex, isDrag) => {
    const { container } = render(<ChatHeader {...baseProps()} splitPaneIndex={splitPaneIndex} />);
    expect(container.querySelector('.drag-region') !== null).toBe(isDrag);
  });

  it('names the outer header, not the static row, as the pane-header container', () => {
    const { container } = render(<ChatHeader {...baseProps()} splitPaneIndex={0} />);
    expect(container.firstElementChild).toHaveClass('@container/pane-header');
    expect(container.firstElementChild?.firstElementChild).not.toHaveClass(
      '@container/pane-header',
    );
  });

  it('shows pane utility buttons in split view without workspace so every pane has the same header affordances', () => {
    const { getByTestId } = render(
      <ChatHeader {...baseProps()} splitPaneIndex={0} gitContextPath={null} />,
    );
    expect(getByTestId('pane-utility-buttons')).toBeInTheDocument();
  });

  it('does not render pane utilities on mobile fullscreen (desktop controls only)', () => {
    const { container } = render(<ChatHeader {...baseProps()} isMobileFullscreen />);
    expect(container.querySelector('[data-testid="pane-utility-buttons"]')).toBeNull();
  });

  // Every MobileChatHeader prop is optional, so typecheck cannot catch a dropped forward.
  it('hands the mobile header its diff, terminal and restore controls', () => {
    const props = baseProps();
    render(
      <ChatHeader {...props} isMobileFullscreen canOpenDiff gitContextPath="/tmp/ws" isArchived />,
    );
    expect(mobileHeaderRender).toHaveBeenLastCalledWith({
      onBackToChats: props.onBackToChats,
      onOpenDiff: props.onOpenDiff,
      canOpenDiff: true,
      diffStats: props.diffStats,
      onOpenTerminal: props.onOpenTerminal,
      canOpenTerminal: true,
      isArchived: true,
      onRestore: props.handleRestoreWorkspace,
      hasModes: true,
    });
  });

  it("offers to restore an archived chat, but not the bot's", async () => {
    const own = render(<ChatHeader {...baseProps()} isArchived />);
    expect(own.getByRole('button', { name: 'Restore workspace' })).toBeInTheDocument();
    own.unmount();
    const bot = render(<ChatHeader {...baseProps()} isArchived />, true);
    await waitFor(() => expect(bot.queryByRole('button', { name: /Restore/ })).toBeNull());
  });

  it('passes showFileTree true in split view and false in single pane when workspace is set', () => {
    const { container: single } = render(<ChatHeader {...baseProps()} gitContextPath="/tmp/ws" />);
    expect(parsePaneUtilityProps(single)?.showFileTree).toBe(false);

    const { container: split } = render(
      <ChatHeader {...baseProps()} splitPaneIndex={1} gitContextPath="/tmp/ws" />,
    );
    expect(parsePaneUtilityProps(split)?.showFileTree).toBe(true);
  });

  it('hands the dock toggles the chat id, what can open and whether there are changes', () => {
    const props = baseProps();
    const { container } = render(
      <ChatHeader
        {...props}
        canOpenDiff
        gitContextPath="/tmp/ws"
        diffStats={{ ...props.diffStats, hasChanges: true }}
      />,
    );
    expect(parsePaneUtilityProps(container)).toEqual({
      panelKey: 'chat-1',
      showFileTree: false,
      fileTreeOpen: false,
      canOpenChanges: true,
      canOpenTerminal: true,
      hasChanges: true,
    });
  });

  it('offers no terminal and no changes without a workspace', () => {
    const { container } = render(<ChatHeader {...baseProps()} gitContextPath={null} />);
    expect(parsePaneUtilityProps(container)).toMatchObject({
      canOpenChanges: false,
      canOpenTerminal: false,
    });
  });

  // The shared sidebar control keeps one horizontal seam, so top-level macOS headers clear the
  // traffic lights vertically. Split panes already have PaneHeader above this row.
  describe('chat menu', () => {
    const queryMenu = () => screen.queryByRole('button', { name: 'Chat actions' });

    it('asks the sidebar to delete this chat, by name', async () => {
      const listener = vi.fn<(event: Event) => void>();
      window.addEventListener('sidebar:delete-chat', listener);
      render(<ChatHeader {...baseProps()} />);

      await userEvent.click(screen.getByRole('button', { name: 'Chat actions' }));
      await userEvent.click(
        await screen.findByRole('menuitem', { name: 'Delete chat permanently' }),
      );
      window.removeEventListener('sidebar:delete-chat', listener);

      expect(listener).toHaveBeenCalledOnce();
      expect(listener.mock.calls[0]?.[0]).toMatchObject({
        detail: { chatId: 'chat-1', chatName: 'Refactor auth' },
      });
    });

    it('is left to the pane header in split view', () => {
      render(<ChatHeader {...baseProps()} splitPaneIndex={0} />);
      expect(queryMenu()).toBeNull();
    });

    it("is not offered for the bot's chat", async () => {
      render(<ChatHeader {...baseProps()} />, true);
      await waitFor(() => expect(queryMenu()).toBeNull());
    });
  });

  describe('macOS traffic-light clearance', () => {
    function setPlatform(platform: 'darwin' | 'win32' | 'linux') {
      (window as unknown as { desktopApi?: { platform: string } }).desktopApi = { platform };
    }

    function rootClassName(container: HTMLElement) {
      return (container.firstElementChild as HTMLElement).className;
    }

    afterEach(() => {
      (window as unknown as { desktopApi?: unknown }).desktopApi = undefined;
    });

    it('adds vertical clearance to the single-pane header when the sidebar is closed', () => {
      setPlatform('darwin');
      const { container } = render(
        <ChatHeader {...baseProps()} isSidebarOpen={false} splitPaneIndex={undefined} />,
      );
      expect(rootClassName(container)).toContain('pt-7');
      expect(rootClassName(container)).not.toContain('pl-20');
    });

    it('keeps the outer header as the split-pane sidebar button containing block', () => {
      setPlatform('darwin');
      const { container } = render(
        <ChatHeader {...baseProps()} isSidebarOpen={false} splitPaneIndex={0} />,
      );

      expect(container.firstElementChild).toHaveClass('relative');
      expect(container.firstElementChild?.firstElementChild).not.toHaveClass('relative');
    });

    it('does not add clearance inside the leftmost split pane', () => {
      setPlatform('darwin');
      const { container } = render(
        <ChatHeader {...baseProps()} isSidebarOpen={false} splitPaneIndex={0} />,
      );
      expect(rootClassName(container)).not.toContain('pt-7');
      expect(rootClassName(container)).not.toContain('pl-20');
    });

    it('does not add clearance inside non-leftmost split panes', () => {
      setPlatform('darwin');
      const { container } = render(
        <ChatHeader {...baseProps()} isSidebarOpen={false} splitPaneIndex={1} />,
      );
      expect(rootClassName(container)).not.toContain('pt-7');
    });

    it('does not add clearance when the sidebar is open', () => {
      setPlatform('darwin');
      const { container } = render(
        <ChatHeader {...baseProps()} isSidebarOpen={true} splitPaneIndex={undefined} />,
      );
      expect(rootClassName(container)).not.toContain('pt-7');
    });

    it('does not add clearance on Windows', () => {
      setPlatform('win32');
      const { container } = render(
        <ChatHeader {...baseProps()} isSidebarOpen={false} splitPaneIndex={undefined} />,
      );
      expect(rootClassName(container)).not.toContain('pt-7');
    });
  });
});
