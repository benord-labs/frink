// @vitest-environment happy-dom

import '@testing-library/jest-dom/vitest';
import { cleanup, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createStore, Provider } from 'jotai';
import { toast } from 'sonner';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  activeOverlayAtom,
  agentsSettingsDialogActiveTabAtom,
  pendingAccountAuthAtom,
} from '../../../lib/atoms';
import { AccountIndicator, ContinueAfterUsageLimit, useIsLoginRemoved } from './account-indicator';

type ListAccount = {
  id: string;
  label: string;
  isDefault: boolean;
  isAuthenticated: boolean;
  connectedAt: null;
  isApiKey: boolean;
  type: string;
};

const snap = vi.hoisted(() => {
  const defaultListAccounts: ListAccount[] = [
    {
      id: 'acc-1',
      label: 'Slice',
      isDefault: true,
      isAuthenticated: true,
      connectedAt: null,
      isApiKey: false,
      type: 'claude-code',
    },
    {
      id: 'acc-2',
      label: 'Backup',
      isDefault: false,
      isAuthenticated: true,
      connectedAt: null,
      isApiKey: false,
      type: 'claude-code',
    },
  ];
  return {
    setDefaultMutate: vi.fn(),
    setProjectAccountMutate: vi.fn(),
    setChatAccountMutateAsync: vi.fn(),
    resolvedAccountInvalidate: vi.fn(),
    listAccountsData: [...defaultListAccounts] as ListAccount[],
    defaultListAccounts,
  };
});

const getResolvedAccountMock = vi.fn();
const getChatMock = vi.fn();

vi.mock('../../../lib/trpc', () => ({
  trpc: {
    useUtils: () => ({
      claudeCode: { getResolvedAccount: { invalidate: snap.resolvedAccountInvalidate } },
    }),
    chats: {
      get: { useQuery: (...args: unknown[]) => getChatMock(...args) ?? { data: undefined } },
      setChatAccount: {
        useMutation: () => ({ mutateAsync: snap.setChatAccountMutateAsync, isPending: false }),
      },
    },
    claudeCode: {
      getResolvedAccount: {
        useQuery: (...args: unknown[]) => getResolvedAccountMock(...args),
      },
      listAccounts: {
        useQuery: () => ({
          data: snap.listAccountsData,
          isLoading: false,
        }),
      },
      setDefault: { useMutation: () => ({ mutate: snap.setDefaultMutate, isPending: false }) },
      setProjectAccount: {
        useMutation: () => ({ mutate: snap.setProjectAccountMutate, isPending: false }),
      },
    },
  },
}));

vi.mock('../../../components/ui/tooltip', () => ({
  Tooltip: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  TooltipTrigger: ({ children }: { children: React.ReactNode; asChild?: boolean }) => (
    <>{children}</>
  ),
  TooltipContent: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="tooltip-content">{children}</div>
  ),
}));

vi.mock('sonner', () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

afterEach(() => {
  cleanup();
  getResolvedAccountMock.mockReset();
  getChatMock.mockReset();
  snap.setDefaultMutate.mockReset();
  snap.setProjectAccountMutate.mockReset();
  snap.setChatAccountMutateAsync.mockReset();
  snap.resolvedAccountInvalidate.mockReset();
  vi.mocked(toast.success).mockReset();
  snap.listAccountsData = [...snap.defaultListAccounts];
});

describe('AccountIndicator', () => {
  it('opens Settings → Accounts from the Manage accounts row', async () => {
    const user = userEvent.setup();
    const store = createStore();

    getResolvedAccountMock.mockReturnValue({
      data: {
        id: 'acc-1',
        label: 'Slice',
        type: 'claude-code' as const,
        isProjectOverride: false,
        isAuthenticated: true,
      },
      isLoading: false,
    });

    render(
      <Provider store={store}>
        <AccountIndicator chatId="chat-1" />
      </Provider>,
    );

    const trigger = screen.getByRole('button', { name: 'AI accounts menu, Slice, Claude' });
    await user.click(trigger);

    await user.click(screen.getByRole('menuitem', { name: /Manage accounts/i }));

    expect(store.get(agentsSettingsDialogActiveTabAtom)).toBe('models');
    expect(store.get(activeOverlayAtom)).toBe('settings');
  });

  describe('before a chat exists', () => {
    const codexRow: ListAccount = {
      id: 'acc-codex',
      label: 'CodexWork',
      isDefault: false,
      isAuthenticated: true,
      connectedAt: null,
      isApiKey: false,
      type: 'codex',
    };
    const signedOutRow: ListAccount = {
      ...codexRow,
      id: 'acc-out',
      label: 'NeedsLogin',
      isAuthenticated: false,
    };
    const defaultAccount = {
      id: 'acc-1',
      label: 'Slice',
      type: 'claude-code' as const,
      isProjectOverride: false,
      isAuthenticated: true,
    };

    function renderNewChat(
      resolved: Record<string, unknown> = defaultAccount,
      accounts = [...snap.defaultListAccounts, codexRow, signedOutRow],
    ) {
      snap.listAccountsData = accounts;
      getResolvedAccountMock.mockReturnValue({ data: resolved, isSuccess: true });
      render(
        <Provider store={createStore()}>
          <AccountIndicator projectId="proj-1" />
        </Provider>,
      );
    }

    const openMenu = () =>
      userEvent.setup().click(screen.getByRole('button', { name: /^AI accounts menu/ }));

    it('lists only signed-in logins, grouped under their provider', async () => {
      renderNewChat();
      await openMenu();

      const menu = screen.getByRole('menu');
      expect(within(menu).getByText('Claude')).toBeInTheDocument();
      expect(within(menu).getByText('OpenAI')).toBeInTheDocument();
      const rows = within(menu)
        .getAllByRole('menuitem')
        .map((el) => el.textContent);
      expect(rows).toEqual(['Backup', 'Slice', 'CodexWork', 'Manage accounts…']);
    });

    it('picks the login for this new chat only, never the project or workspace default', async () => {
      renderNewChat();
      await openMenu();
      await userEvent.setup().click(screen.getByRole('menuitem', { name: 'CodexWork' }));

      expect(
        screen.getByRole('button', { name: 'AI accounts menu, CodexWork, OpenAI' }),
      ).toBeInTheDocument();
      expect(screen.getByTestId('tooltip-content')).toHaveTextContent('Chosen for this chat');
      expect(snap.setProjectAccountMutate).not.toHaveBeenCalled();
      expect(snap.setDefaultMutate).not.toHaveBeenCalled();
    });

    it('starts on the project default and says where it comes from', () => {
      renderNewChat();

      expect(getResolvedAccountMock).toHaveBeenCalledWith(
        { projectId: 'proj-1' },
        expect.anything(),
      );
      const tooltip = screen.getByTestId('tooltip-content');
      expect(tooltip).toHaveTextContent('Workspace default for this project');
      expect(tooltip).toHaveTextContent('Your choice applies to this new chat only.');
    });

    it('names a project-specific default on the badge', () => {
      renderNewChat({ ...defaultAccount, isProjectOverride: true });

      expect(
        screen.getByRole('button', {
          name: 'AI accounts menu, Slice, Claude, project-specific default',
        }),
      ).toBeInTheDocument();
      expect(screen.getByTestId('tooltip-content')).toHaveTextContent('Project-specific account');
    });

    it('marks exactly one row active when two logins share a label', async () => {
      renderNewChat({ ...defaultAccount, id: 'c2', label: 'Shared', type: 'codex' }, [
        { ...snap.defaultListAccounts[0], id: 'c1', label: 'Shared' },
        { ...codexRow, id: 'c2', label: 'Shared' },
      ]);
      await openMenu();

      const [claudeRow, codexShared] = screen.getAllByRole('menuitem', { name: /Shared/ });
      expect(within(codexShared).getByLabelText('Active')).toBeInTheDocument();
      expect(within(claudeRow).queryByLabelText('Active')).toBeNull();
    });

    it('says so when no login is signed in', async () => {
      renderNewChat(defaultAccount, [signedOutRow]);
      await openMenu();

      expect(screen.getByText('No signed-in accounts.')).toBeInTheDocument();
    });
  });

  it('sets models tab when choosing Manage accounts while settings overlay is already open on another tab', async () => {
    const user = userEvent.setup();
    const store = createStore();
    store.set(activeOverlayAtom, 'settings');
    store.set(agentsSettingsDialogActiveTabAtom, 'keyboard');

    getResolvedAccountMock.mockReturnValue({
      data: {
        id: 'acc-1',
        label: 'Slice',
        type: 'claude-code' as const,
        isProjectOverride: false,
        isAuthenticated: true,
      },
      isLoading: false,
    });

    render(
      <Provider store={store}>
        <AccountIndicator chatId="chat-1" />
      </Provider>,
    );

    await user.click(screen.getByRole('button', { name: 'AI accounts menu, Slice, Claude' }));
    await user.click(screen.getByRole('menuitem', { name: /Manage accounts/i }));

    expect(store.get(agentsSettingsDialogActiveTabAtom)).toBe('models');
    expect(store.get(activeOverlayAtom)).toBe('settings');
  });

  it('renders account and provider inline on the trigger (label - provider)', () => {
    getResolvedAccountMock.mockReturnValue({
      data: {
        label: 'K-Claude',
        type: 'claude-code' as const,
        isProjectOverride: true,
        isAuthenticated: true,
      },
      isLoading: false,
    });

    render(
      <Provider store={createStore()}>
        <AccountIndicator chatId="chat-1" />
      </Provider>,
    );

    // A chat's own account is not a project default, even when it matches the project's.
    const trigger = screen.getByRole('button', { name: 'AI accounts menu, K-Claude, Claude' });
    expect(trigger).toHaveTextContent(/K-Claude\s*-\s*Claude$/);
    expect(trigger.textContent).not.toMatch(/·\s*project/i);
  });

  it('sheds the provider, then the label and chevron, by the pane-header width while the name keeps both', () => {
    getResolvedAccountMock.mockReturnValue({
      data: { label: 'Personal', type: 'claude-code' as const, isAuthenticated: true },
      isLoading: false,
    });

    render(
      <Provider store={createStore()}>
        <AccountIndicator chatId="chat-1" />
      </Provider>,
    );

    const trigger = screen.getByRole('button', { name: 'AI accounts menu, Personal, Claude' });
    const [glyph, chevron] = trigger.querySelectorAll('svg');
    const label = trigger.firstElementChild?.nextElementSibling;
    if (!(label instanceof HTMLElement)) throw new Error('account label not rendered');
    expect(trigger).toHaveClass('max-w-[min(14rem,100%)]');
    // Same 24px ghost button as the pane icons beside it; a 24px square once only the glyph shows.
    expect(trigger).toHaveClass('h-6', 'bg-transparent', 'text-foreground');
    expect(trigger).toHaveClass('@max-[18.5rem]/pane-header:w-6');
    expect(glyph).not.toHaveClass('@max-[18.5rem]/pane-header:hidden');
    expect(label).toHaveClass('@max-[18.5rem]/pane-header:hidden');
    expect(chevron).toHaveClass('@max-[18.5rem]/pane-header:hidden');
    expect(within(label).getByText(/- Claude$/)).toHaveClass('@max-[26rem]/pane-header:hidden');
  });

  it('applies warning styles when the resolved account is not authenticated', () => {
    getResolvedAccountMock.mockReturnValue({
      data: {
        label: 'Stale',
        type: 'claude-code' as const,
        isProjectOverride: false,
        isAuthenticated: false,
      },
      isLoading: false,
    });

    render(
      <Provider store={createStore()}>
        <AccountIndicator chatId="chat-1" />
      </Provider>,
    );

    const trigger = screen.getByRole('button', { name: 'AI accounts menu, Stale, Claude' });
    // AA text token + the persisting warning tint (asserted separately: the old /amber-500/
    // regex would pass vacuously off the bg class alone).
    expect(trigger.className).toMatch(/text-warning/);
    expect(trigger.className).toMatch(/status-warning/);
  });

  describe('in an existing chat', () => {
    const codexRow: ListAccount = {
      id: 'acc-codex',
      label: 'CodexWork',
      isDefault: false,
      isAuthenticated: true,
      connectedAt: null,
      isApiKey: false,
      type: 'codex',
    };

    async function openChatMenu(isBlocked = false) {
      snap.listAccountsData = [...snap.defaultListAccounts, codexRow];
      snap.setChatAccountMutateAsync.mockResolvedValue({
        providerChanged: false,
        modesReset: [],
      });
      getChatMock.mockReturnValue({ data: { id: 'chat-1', provider: 'claude-code' } });
      getResolvedAccountMock.mockReturnValue({
        data: {
          id: 'acc-1',
          label: 'Slice',
          type: 'claude-code',
          isAuthenticated: true,
          isBlocked,
        },
        isLoading: false,
      });
      render(
        <Provider store={createStore()}>
          <AccountIndicator chatId="chat-1" />
        </Provider>,
      );
      const user = userEvent.setup();
      await user.click(screen.getByRole('button', { name: /AI accounts menu, Slice/ }));
      return user;
    }

    it("lists every signed-in login by provider, with the chat's own checked", async () => {
      await openChatMenu();

      const rows = screen.getAllByRole('menuitem').map((el) => el.textContent);
      expect(rows).toEqual(['Backup', 'Slice', 'CodexWork', 'Manage accounts…']);
      expect(screen.getByLabelText('Active').closest('[role="menuitem"]')).toHaveTextContent(
        'Slice',
      );
      expect(screen.getByText('This chat uses Slice')).toBeInTheDocument();
      expect(
        screen.getByText(/Pick another account here to switch this chat\./),
      ).toBeInTheDocument();
    });

    it('moves the chat to another login of its provider at once, never the project or default', async () => {
      const user = await openChatMenu();
      await user.click(screen.getByRole('menuitem', { name: 'Backup' }));

      expect(snap.setChatAccountMutateAsync).toHaveBeenCalledWith({
        chatId: 'chat-1',
        accountId: 'acc-2',
      });
      await waitFor(() =>
        expect(toast.success).toHaveBeenCalledWith(
          'This chat now uses Backup. Its next reply reads the conversation again without the prompt cache.',
        ),
      );
      expect(snap.setProjectAccountMutate).not.toHaveBeenCalled();
      expect(snap.setDefaultMutate).not.toHaveBeenCalled();
    });

    it("does nothing when the chat's own login is picked again", async () => {
      const user = await openChatMenu();
      await user.click(screen.getByRole('menuitem', { name: /^Slice/ }));

      expect(snap.setChatAccountMutateAsync).not.toHaveBeenCalled();
      expect(toast.success).not.toHaveBeenCalled();
    });

    it('asks before another provider takes over, and leaves the chat alone on Cancel', async () => {
      const user = await openChatMenu();
      await user.click(screen.getByRole('menuitem', { name: 'CodexWork' }));

      const dialog = await screen.findByRole('alertdialog');
      expect(within(dialog).getByText('Switch this chat to OpenAI?')).toBeInTheDocument();
      expect(within(dialog).getByText(/shared with OpenAI\./)).toBeInTheDocument();
      await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
      expect(snap.setChatAccountMutateAsync).not.toHaveBeenCalled();

      await user.click(screen.getByRole('button', { name: /AI accounts menu, Slice/ }));
      await user.click(screen.getByRole('menuitem', { name: 'CodexWork' }));
      snap.setChatAccountMutateAsync.mockResolvedValue({
        providerChanged: true,
        modesReset: ['plan'],
      });
      await user.click(await screen.findByRole('button', { name: 'Switch to OpenAI' }));
      expect(snap.setChatAccountMutateAsync).toHaveBeenCalledWith({
        chatId: 'chat-1',
        accountId: 'acc-codex',
      });
      await waitFor(() =>
        expect(toast.info).toHaveBeenCalledWith(
          "Plan mode isn't available for OpenAI yet. Those tabs are back in Agent mode.",
        ),
      );
    });

    it('says the login was removed instead of naming the stand-in login', async () => {
      await openChatMenu(true);

      expect(screen.getByText("This chat's login was removed")).toBeInTheDocument();
      expect(screen.queryByText(/This chat uses/)).not.toBeInTheDocument();
    });
  });

  describe('ContinueAfterUsageLimit', () => {
    const onRetry = vi.fn();

    function renderAfterError(
      usageLimited: boolean,
      accounts: ListAccount[],
      provider: ListAccount['type'] = 'claude-code',
      resolved: unknown = { id: 'acc-1', label: 'Slice', type: provider, isAuthenticated: true },
      sameProviderOnly = false,
    ) {
      snap.listAccountsData = accounts;
      snap.setChatAccountMutateAsync.mockResolvedValue({
        providerChanged: false,
        modesReset: [],
      });
      getChatMock.mockReturnValue({ data: { id: 'chat-1', provider } });
      getResolvedAccountMock.mockReturnValue({ data: resolved, isLoading: false });
      const store = createStore();
      const ui = () => (
        <Provider store={store}>
          <ContinueAfterUsageLimit
            chatId="chat-1"
            usageLimited={usageLimited}
            onRetry={onRetry}
            sameProviderOnly={sameProviderOnly}
          />
        </Provider>
      );
      const { rerender } = render(ui());
      /** The chat's login as read back after a switch, which is when the retry is sent. */
      const readBack = (account: { id: string; label: string; type: string }) => {
        getResolvedAccountMock.mockReturnValue({
          data: { ...account, isAuthenticated: true },
          isLoading: false,
        });
        rerender(ui());
      };
      return { store, readBack };
    }

    const buttonLabels = () => screen.getAllByRole('button').map((b) => b.textContent);

    const codexRow = (id: string, label: string): ListAccount => ({
      id,
      label,
      isDefault: false,
      isAuthenticated: true,
      connectedAt: null,
      isApiKey: false,
      type: 'codex',
    });

    afterEach(() => onRetry.mockReset());

    it('re-stamps the chat onto another Claude login, then resends the failed turn', async () => {
      const { readBack } = renderAfterError(true, [
        ...snap.defaultListAccounts,
        codexRow('acc-x', 'Work'),
      ]);

      expect(buttonLabels()).toEqual(['Retry with Backup', 'Continue with…']);
      await userEvent.setup().click(screen.getByRole('button', { name: 'Retry with Backup' }));

      expect(snap.setChatAccountMutateAsync).toHaveBeenCalledWith({
        chatId: 'chat-1',
        accountId: 'acc-2',
      });
      // Not before the new login is read back: the retry would still carry the old login's state.
      expect(onRetry).not.toHaveBeenCalled();
      readBack({ id: 'acc-2', label: 'Backup', type: 'claude-code' });
      await waitFor(() => expect(onRetry).toHaveBeenCalledTimes(1));
    });

    it('moves a Codex chat at its limit onto another provider without asking', async () => {
      const user = userEvent.setup();
      const { readBack } = renderAfterError(
        true,
        [...snap.defaultListAccounts, codexRow('acc-codex', 'OpenAI')],
        'codex',
        { id: 'acc-codex', label: 'OpenAI', type: 'codex', isAuthenticated: true },
      );

      expect(buttonLabels()).toEqual(['Add account…', 'Continue with…']);
      await user.click(screen.getByRole('button', { name: 'Continue with…' }));
      await user.click(screen.getByRole('menuitem', { name: 'Backup' }));

      expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
      expect(snap.setChatAccountMutateAsync).toHaveBeenCalledWith({
        chatId: 'chat-1',
        accountId: 'acc-2',
      });
      readBack({ id: 'acc-2', label: 'Backup', type: 'claude-code' });
      await waitFor(() => expect(onRetry).toHaveBeenCalledTimes(1));
    });

    it('keeps a chat a Flow runs on its own provider', () => {
      renderAfterError(
        true,
        [...snap.defaultListAccounts, codexRow('acc-x', 'Work')],
        undefined,
        undefined,
        true,
      );

      expect(buttonLabels()).toEqual(['Retry with Backup']);
    });

    it('offers Add account, opening Settings, when no other Claude login is signed in', async () => {
      const [active, backup] = snap.defaultListAccounts;
      const { store } = renderAfterError(true, [active, { ...backup, isAuthenticated: false }]);

      expect(screen.queryByText(/Retry with/)).not.toBeInTheDocument();
      await userEvent.setup().click(screen.getByRole('button', { name: 'Add account…' }));

      expect(store.get(agentsSettingsDialogActiveTabAtom)).toBe('models');
    });

    it('resends on the stand-in login once it is read back as signed in', async () => {
      const { readBack } = renderAfterError(false, snap.defaultListAccounts, undefined, {
        id: 'acc-1',
        label: 'Slice',
        type: 'claude-code',
        isAuthenticated: true,
        isBlocked: true,
      });
      await userEvent.setup().click(screen.getByRole('button', { name: 'Retry with Slice' }));

      expect(onRetry).not.toHaveBeenCalled();
      readBack({ id: 'acc-1', label: 'Slice', type: 'claude-code' });
      await waitFor(() => expect(onRetry).toHaveBeenCalledTimes(1));
    });

    it("offers every signed-in login once the chat's own was removed", () => {
      renderAfterError(false, [...snap.defaultListAccounts, codexRow('acc-x', 'Work')], undefined, {
        id: 'acc-1',
        label: 'Slice',
        type: 'claude-code',
        isAuthenticated: true,
        isBlocked: true,
      });

      expect(buttonLabels()).toEqual(['Retry with Slice', 'Retry with Backup', 'Continue with…']);
    });

    it('offers to sign in again, or another provider, when a Codex chat has no login left', () => {
      // No OpenAI login is left, so the chat resolves no account at all.
      renderAfterError(false, snap.defaultListAccounts, 'codex', null);

      expect(buttonLabels()).toEqual(['Sign in to OpenAI…', 'Continue with…']);
    });

    it('stays hidden for errors other than a usage limit', () => {
      renderAfterError(false, snap.defaultListAccounts);

      expect(screen.queryByRole('button')).not.toBeInTheDocument();
    });

    it('names no provider when the chat is on one Frink does not know', () => {
      renderAfterError(false, snap.defaultListAccounts, 'someday-agent', null);

      expect(buttonLabels()).toEqual(['Add account…', 'Continue with…']);
    });
  });

  it.each([
    ['opencode', 'OpenCode'],
    ['copilot', 'GitHub Copilot'],
    ['cursor', 'Cursor'],
  ])(
    'lists %s logins in the new-chat picker on macOS, under a heading tagged Preview',
    async (type, name) => {
      const [claudeRow] = snap.defaultListAccounts;
      snap.listAccountsData = [
        claudeRow,
        { ...claudeRow, id: 'acc-agent', label: 'AgentWork', type, isDefault: false },
      ];
      getResolvedAccountMock.mockReturnValue({ data: claudeRow, isSuccess: true });
      Object.defineProperty(window, 'desktopApi', {
        value: { platform: 'darwin' },
        configurable: true,
      });
      try {
        render(
          <Provider store={createStore()}>
            <AccountIndicator projectId="proj-1" />
          </Provider>,
        );
        await userEvent.setup().click(screen.getByRole('button', { name: /^AI accounts menu/ }));

        const menu = screen.getByRole('menu');
        expect(within(menu).getByText('AgentWork')).toBeInTheDocument();
        expect(within(menu).getByText(name)).toHaveTextContent('Preview');
        expect(within(menu).getByText('Claude')).not.toHaveTextContent('Preview');
      } finally {
        Reflect.deleteProperty(window, 'desktopApi');
      }
    },
  );

  it.each([
    ['opencode', 'OpenCode'],
    ['copilot', 'GitHub Copilot'],
  ] as const)(
    'says a %s that is no longer installed was not found, and reconnects on its own page',
    async (type, name) => {
      getResolvedAccountMock.mockReturnValue({
        data: {
          label: 'OpenCodeWork',
          type,
          source: `${type}-passthrough`,
          isProjectOverride: false,
          isAuthenticated: false,
        },
        isLoading: false,
      });
      const store = createStore();
      render(
        <Provider store={store}>
          <AccountIndicator chatId="chat-1" />
        </Provider>,
      );

      expect(
        screen.getByText(
          `${name} is no longer installed on this computer. Click for the Reconnect option.`,
        ),
      ).toBeInTheDocument();
      expect(screen.queryByText(/API key/)).not.toBeInTheDocument();
      await userEvent.setup().click(screen.getByRole('button', { name: /^AI accounts menu/ }));
      await userEvent.setup().click(screen.getByRole('menuitem', { name: `Reconnect ${name}` }));
      expect(store.get(pendingAccountAuthAtom)).toEqual({
        mode: 'reauth',
        accountLabel: 'OpenCodeWork',
        returnToSettings: false,
        provider: type,
      });
    },
  );
});

describe('useIsLoginRemoved', () => {
  it.each([
    ['its login is gone', null, true],
    ['only a stand-in is left', { isBlocked: true }, true],
    ['its login is there', { isBlocked: false }, false],
    ['the answer is not in yet', undefined, false],
  ])('when %s', (_when, data, isRemoved) => {
    getResolvedAccountMock.mockReturnValue({ data });
    const { result } = renderHook(() => useIsLoginRemoved('chat-1'));
    expect(result.current).toBe(isRemoved);
  });
});
