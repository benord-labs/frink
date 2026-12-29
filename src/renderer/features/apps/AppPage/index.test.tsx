// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import type { Operation } from '@trpc/client';
import { createStore, Provider } from 'jotai';
import { toast, Toaster } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppListItem, AppRunState } from '../../../../shared/types/apps';
import type { BrowserPageState, BrowserState } from '../../../../shared/types/browser';
import { TooltipProvider } from '@/components/ui/tooltip';
import { activeAppIdAtom, openAppAtom } from '@/lib/atoms';
import { createBrowserStateStore } from '@/lib/browser/browser-state';
import { newTestQueryClient, renderWithTrpc } from '@/lib/test-utils/render-with-trpc';
import { AppPage } from '.';

// `lib/trpc` wires its ipc client at import time, so the preload bridge must exist first.
vi.hoisted(() => {
  Object.assign(globalThis, {
    electronTRPC: { onMessage: () => () => undefined, sendMessage: () => undefined },
  });
});

const actions = {
  reload: vi.fn(),
  zoom: vi.fn(),
  answerExternalLink: vi.fn(),
  showDownload: vi.fn(),
  back: vi.fn(),
  closePage: vi.fn(),
  openExternal: vi.fn(),
};
const actionKeys: string[] = [];
function createActions(key: string) {
  actionKeys.push(key);
  return actions;
}
/** What main reports about the app's page. */
const feeds = new Map<string, (state: BrowserState) => void>();
const push = (state: BrowserState): void => feeds.get(state.chatId)?.(state);
const browserStore = createBrowserStateStore((key, onState) => {
  feeds.set(key, onState);
  return () => feeds.delete(key);
});

const STOCKROOM: AppListItem = {
  id: 'stockroom',
  name: 'Stockroom',
  description: 'Track what you buy and sell',
  origin: 'http://127.0.0.1:4321',
  page: '/',
  icon: null,
  mcp: { url: '/mcp', auth: 'bearer' },
  tools: 'on',
  local: null,
};

const FOLDER = '/Users/me/projects/stockroom';
const runBy = (state: AppRunState): Partial<AppListItem> => ({ local: { folder: FOLDER, state } });
const RUNNING = runBy({ phase: 'running' });

function browserState(page: Partial<BrowserPageState> = {}): BrowserState {
  return {
    chatId: 'app:stockroom',
    activePageId: 'p1',
    emulation: {},
    pages: [
      {
        pageId: 'p1',
        url: 'http://127.0.0.1:4321/',
        title: 'Stockroom',
        loading: false,
        canGoBack: false,
        canGoForward: false,
        crashed: false,
        errorCount: 0,
        ownerSubChatId: null,
        controller: { kind: 'none' },
        caption: null,
        ...page,
      },
    ],
  };
}

let apps: AppListItem[] = [];
const calls: Array<Pick<Operation, 'path' | 'input'>> = [];
/** What main refuses, by operation, and why. */
const failures = new Map<string, string>();
let tokenLeft = false;
let output = '';
/** Main says once that something changed when this settles. */
let changed: Promise<void> = Promise.resolve();

async function answer({ path, input }: Operation) {
  calls.push({ path, input });
  const failure = failures.get(path);
  if (failure) throw new Error(failure);
  if (path === 'apps.list') return apps;
  if (path === 'apps.output') return output;
  if (path === 'apps.changed') return changed;
  if (path === 'apps.remove') {
    apps = [];
    return { tokenLeft };
  }
  if (path === 'apps.connectTools') apps = [{ ...STOCKROOM, tools: 'on' }];
  return null;
}

const inputsOf = (path: string) => calls.filter((call) => call.path === path).map((c) => c.input);

async function renderPage(app: Partial<AppListItem> = {}, isMobile = false) {
  apps = [{ ...STOCKROOM, ...app }];
  const onClose = vi.fn();
  const store = createStore();
  store.set(openAppAtom, 'stockroom');
  const queries = newTestQueryClient();
  renderWithTrpc(
    <Provider store={store}>
      <TooltipProvider>
        <AppPage
          isMobile={isMobile}
          onClose={onClose}
          browserStore={browserStore}
          createActions={createActions}
        />
      </TooltipProvider>
      <Toaster />
    </Provider>,
    answer,
    queries,
  );
  await screen.findByRole('heading', { name: 'Stockroom' });
  /** What main does on a new phase: the list is read again. */
  const moveTo = async (state: AppRunState) => {
    apps = [{ ...STOCKROOM, ...runBy(state) }];
    await act(() => queries.invalidateQueries({ queryKey: [['apps', 'list']] }));
  };
  return Object.assign(onClose, { store, moveTo });
}

const show = (page?: Partial<BrowserPageState>) => act(() => push(browserState(page)));
const slot = () => document.querySelector('[data-browser-slot]');

const findToast = async (text: string | RegExp) =>
  (await screen.findByText(text)).closest('[data-sonner-toast]');

async function choose(item: string) {
  fireEvent.keyDown(screen.getByRole('button', { name: 'Stockroom options' }), { key: 'Enter' });
  fireEvent.click(await screen.findByRole('menuitem', { name: item }));
}

beforeEach(() => {
  calls.length = 0;
  failures.clear();
  tokenLeft = false;
  output = '';
  changed = Promise.resolve();
  actionKeys.length = 0;
});
afterEach(() => {
  cleanup();
  toast.dismiss();
  vi.clearAllMocks();
});

describe('a site an app linked to', () => {
  const showLink = (page: Partial<BrowserPageState> = {}, more: Partial<BrowserState> = {}) => {
    const { pages, ...state } = browserState();
    const url = 'https://www.example.com/sign-in?next=%2F';
    const link = { ...pages[0], pageId: 'l1', url, ...page };
    act(() =>
      push({ ...state, chatId: 'app-links:stockroom', activePageId: 'l1', pages: [link], ...more }),
    );
  };

  it('takes the place of the app, says where it is, and goes back', async () => {
    await renderPage(RUNNING);
    show();
    showLink();
    expect(document.querySelectorAll('[data-browser-slot]')).toHaveLength(1);
    expect(screen.getByText('www.example.com')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open in your browser' }));
    expect(actions.openExternal).toHaveBeenCalledWith('l1');
    await choose('Reload');
    expect(actions.reload).toHaveBeenCalledExactlyOnceWith('l1');
    fireEvent.click(screen.getByRole('button', { name: 'Back to Stockroom' }));
    expect(actions.closePage).toHaveBeenCalledExactlyOnceWith('l1');
    act(() =>
      push({ ...browserState(), chatId: 'app-links:stockroom', activePageId: null, pages: [] }),
    );
    expect(screen.queryByText('www.example.com')).toBeNull();
    expect(slot()).not.toBeNull();
  });

  it('is not drawn before it answers, and has a way back once it moved on', async () => {
    await renderPage(RUNNING);
    show();
    showLink({ url: '', loading: true });
    expect(slot()).toBeNull();
    expect(screen.getByText('Opening the page…')).toBeInTheDocument();
    showLink();
    expect(slot()).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Previous page' })).toBeNull();
    showLink({ canGoBack: true });
    fireEvent.click(screen.getByRole('button', { name: 'Previous page' }));
    expect(actions.back).toHaveBeenCalledWith('l1');
  });

  it('leaves the app in view when the link was to a file', async () => {
    await renderPage(RUNNING);
    show();
    const file = { id: 'd1', name: 'stock.csv', path: '/dl/stock.csv', at: Date.now() };
    showLink({ url: '' }, { downloads: [{ ...file, status: 'done' }] });
    expect(slot()).not.toBeNull();
    expect(screen.queryByRole('button', { name: 'Back to Stockroom' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show in folder' }));
    expect(actions.showDownload).toHaveBeenCalledWith('d1');
  });

  it('can be tried again when it did not load', async () => {
    await renderPage(RUNNING);
    showLink({
      loadError: { code: -105, description: 'ERR_NAME_NOT_RESOLVED', url: 'https://x.y/' },
    });
    expect(slot()).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /again|retry/i }));
    expect(actions.reload).toHaveBeenCalledWith('l1');
  });
});

describe('AppPage', () => {
  it('asks main for the app page, says it is opening, then shows the page itself', async () => {
    await renderPage();
    expect(screen.getByRole('status')).toHaveTextContent('Opening Stockroom…');
    expect(inputsOf('apps.open')).toEqual([{ id: 'stockroom' }]);
    expect(new Set(actionKeys)).toEqual(new Set(['app:stockroom', 'app-links:stockroom']));

    // Nothing has arrived yet, so a blank page is not drawn over Frink.
    show({ url: '', loading: true });
    expect(screen.getByText('Opening Stockroom…')).toBeInTheDocument();
    expect(slot()).toBeNull();

    show();
    expect(slot()).not.toBeNull();
    expect(screen.queryByText('Opening Stockroom…')).not.toBeInTheDocument();
  });

  it('says when the app is not running and tries again', async () => {
    await renderPage();
    const url = 'http://127.0.0.1:4321/';
    show({ loadError: { code: -102, description: 'ERR_CONNECTION_REFUSED', url } });
    expect(screen.getByText("Stockroom isn't running")).toBeInTheDocument();
    expect(slot()).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(actions.reload).toHaveBeenCalledWith('p1');
  });

  it('shows why the page could not be opened, and opens it again on request', async () => {
    failures.set('apps.open', 'Too many browsers are busy right now.');
    await renderPage();
    expect(await screen.findByText('Too many browsers are busy right now.')).toBeInTheDocument();
    failures.clear();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(inputsOf('apps.open')).toHaveLength(2));
  });

  it('says the app closed its page, and opens it again only on request', async () => {
    await renderPage();
    show();
    act(() => push({ ...browserState(), pages: [], activePageId: null }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Stockroom closed its page.');
    expect(inputsOf('apps.open')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(inputsOf('apps.open')).toHaveLength(2));
  });

  it('gives the page the keyboard once it shows, and again when its tab is chosen again', async () => {
    const { store } = await renderPage();
    show({ url: '', loading: true });
    expect(inputsOf('apps.focus')).toEqual([]);
    show();
    await waitFor(() => expect(inputsOf('apps.focus')).toEqual([{ id: 'stockroom' }]));
    // Page updates and a closing menu leave the keyboard where it is.
    show({ title: 'Stock' });
    fireEvent.keyDown(screen.getByRole('button', { name: 'Stockroom options' }), { key: 'Enter' });
    fireEvent.keyDown(await screen.findByRole('menu'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
    expect(inputsOf('apps.focus')).toHaveLength(1);
    act(() => screen.getByRole('button', { name: 'Stockroom options' }).blur());
    act(() => store.set(openAppAtom, 'stockroom'));
    await waitFor(() => expect(inputsOf('apps.focus')).toHaveLength(2));
  });

  it('does not take the keyboard from something else the user turned to', async () => {
    await renderPage();
    act(() => screen.getByRole('button', { name: 'Stockroom options' }).focus());
    show();
    expect(slot()).not.toBeNull();
    expect(inputsOf('apps.focus')).toEqual([]);
  });

  it('answers the reload key, and leaves it to the page to ignore the address key', async () => {
    await renderPage();
    show();
    const isMac = /mac/i.test(navigator.platform);
    const press = (key: string) =>
      fireEvent.keyDown(window, { key, code: `Key${key}`, metaKey: isMac, ctrlKey: !isMac });
    press('l');
    expect(actions.reload).not.toHaveBeenCalled();
    press('r');
    expect(actions.reload).toHaveBeenCalledExactlyOnceWith('p1');
  });

  it('offers a way back to chats only where the sidebar cannot be shown', async () => {
    await renderPage();
    expect(screen.queryByRole('button', { name: 'View chats' })).not.toBeInTheDocument();
    cleanup();
    const onClose = await renderPage({}, true);
    fireEvent.click(screen.getByRole('button', { name: 'View chats' }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('closes when the app is no longer in Frink', async () => {
    const onClose = await renderPage();
    apps = [];
    cleanup();
    const store = createStore();
    store.set(activeAppIdAtom, 'stockroom');
    renderWithTrpc(
      <Provider store={store}>
        <AppPage isMobile={false} onClose={onClose} />
      </Provider>,
      answer,
    );
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });
});

describe('an app Frink runs', () => {
  it('shows setup and start, and opens the page only once the app is up', async () => {
    const { moveTo } = await renderPage(runBy({ phase: 'setting_up' }));
    expect(screen.getByRole('status')).toHaveTextContent('Setting up Stockroom…');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(inputsOf('apps.cancel')).toEqual([{ id: 'stockroom' }]));
    await moveTo({ phase: 'starting' });
    expect(await screen.findByText('Starting Stockroom…')).toBeInTheDocument();
    expect(inputsOf('apps.open')).toEqual([]);
    await moveTo({ phase: 'running' });
    await waitFor(() => expect(inputsOf('apps.open')).toEqual([{ id: 'stockroom' }]));
    show();
    expect(slot()).not.toBeNull();
  });

  it('opens a fresh page after a restart, without saying the app closed it', async () => {
    const { moveTo } = await renderPage(RUNNING);
    show();
    await moveTo({ phase: 'starting' });
    expect(await screen.findByText('Starting Stockroom…')).toBeInTheDocument();
    act(() => push({ ...browserState(), pages: [], activePageId: null }));
    await moveTo({ phase: 'running' });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await waitFor(() => expect(inputsOf('apps.open')).toHaveLength(2));
  });

  it('does not blame the app for a page that went because the app stopped', async () => {
    const { moveTo } = await renderPage(RUNNING);
    show();
    act(() => push({ ...browserState(), pages: [], activePageId: null }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    await moveTo({ phase: 'starting' });
    expect(await screen.findByText('Starting Stockroom…')).toBeInTheDocument();
  });

  it('says why it stopped, shows what it printed as plain text, and tries again', async () => {
    output = 'error: <b>boom</b>';
    const message = 'Stockroom needs bun, but it is not on this computer.';
    await renderPage(runBy({ phase: 'stopped', message }));
    expect(screen.getByRole('alert')).toHaveTextContent(`Stockroom isn't running${message}`);
    expect(inputsOf('apps.output')).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Show details' }));
    expect(await screen.findByText(output)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Hide details' }));
    expect(screen.queryByText(output)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(inputsOf('apps.start')).toEqual([{ id: 'stockroom' }]));
  });

  it.each<[string, AppRunState]>([
    ['the app stops', { phase: 'starting' }],
    ['another try fails at once', { phase: 'stopped', message: 'Stockroom is somewhere else.' }],
  ])('reads the open last lines again when %s', async (_what, before) => {
    let change = (): void => undefined;
    changed = new Promise((resolve) => (change = resolve));
    output = 'the first words';
    await renderPage(runBy(before));
    fireEvent.click(screen.getByRole('button', { name: 'Show details' }));
    expect(await screen.findByText('the first words')).toBeInTheDocument();
    output = '';
    const message = 'Stockroom stopped before it was ready.';
    apps = [{ ...STOCKROOM, ...runBy({ phase: 'stopped', message }) }];
    change();
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(await screen.findByText('Nothing to show yet.')).toBeInTheDocument();
  });

  it('asks before running new commands, and allows only what it showed', async () => {
    const commands = { setup: null, start: 'node <i>new</i>.js' };
    failures.set('apps.approve', "This app's commands just changed. Check them again.");
    const bot = { sites: ['https://www.example.com'], why: '' };
    await renderPage(runBy({ phase: 'changed', commands, bot }));
    expect(screen.getByRole('alert')).toHaveTextContent('Stockroom has changed');
    expect(screen.getByText('https://www.example.com')).toBeInTheDocument();
    expect(screen.getByText(commands.start)).toBeInTheDocument();
    expect(screen.getByText(/runs on this computer with the same access you have/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Allow and start' }));
    expect(await screen.findByText(/commands just changed/)).toBeInTheDocument();
    expect(inputsOf('apps.approve')).toEqual([{ id: 'stockroom', commands, bot }]);
    expect(inputsOf('apps.start')).toEqual([]);
  });

  it.each([
    ['ask', 'Pip asks you before each job.'],
    ['auto', 'You said “Yes, always”, so Pip starts each job without asking.'],
    ['off', 'You told Pip to do no jobs for Stockroom, and that stays so.'],
  ] as const)('says what a yes leaves of the rule for the bot (%s)', async (botMode, words) => {
    const commands = { setup: null, start: 'node new.js' };
    const bot = { sites: ['https://www.example.com'], why: '' };
    await renderPage(runBy({ phase: 'changed', commands, bot, botMode }));
    expect(screen.getByText(words)).toBeInTheDocument();
  });

  it.each(['ask', 'off'] as const)(
    'says what a yes to pages leaves of the rule (%s)',
    async (botMode) => {
      const commands = { setup: null, start: 'node new.js' };
      const bot = { sites: [], why: 'Show you new listings', reads: ['https://www.example.com'] };
      await renderPage(runBy({ phase: 'changed', commands, bot, botMode }));
      expect(
        screen.getByText('Read pages on www.example.com in your browser, signed in as you'),
      ).toBeInTheDocument();
      const off = screen.queryByText('You turned this off, and it stays off.');
      expect(off !== null).toBe(botMode === 'off');
    },
  );

  it('says which news a yes leaves off', async () => {
    const commands = { setup: null, start: 'node new.js' };
    const tells = { bought: 'You bought a phone', sold: 'You sold a phone' };
    const bot = { sites: [], why: '', tells };
    await renderPage(runBy({ phase: 'changed', commands, bot, botMuted: ['sold'] }));
    expect(
      screen.getByText('Pip will tell you when Stockroom says: “You bought a phone”.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('You turned this off, and it stays off: “You sold a phone”.'),
    ).toBeInTheDocument();
  });

  it('starts the app when its page finds nobody answering, and reloads after a crash', async () => {
    await renderPage(RUNNING);
    const url = 'http://127.0.0.1:4321/';
    show({ loadError: { code: -102, description: 'ERR_CONNECTION_REFUSED', url } });
    expect(screen.getByText('Try again and Frink will start it.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(inputsOf('apps.start')).toEqual([{ id: 'stockroom' }]));
    expect(actions.reload).not.toHaveBeenCalled();
    show({ crashed: true });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(actions.reload).toHaveBeenCalledExactlyOnceWith('p1');
  });
});

describe('the app menu', () => {
  it('offers restart and the folder, never a token, for an app Frink runs', async () => {
    await renderPage({ ...RUNNING, tools: 'off' });
    fireEvent.keyDown(screen.getByRole('button', { name: 'Stockroom options' }), { key: 'Enter' });
    await screen.findByRole('menu');
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
      'Reload',
      'Restart',
      'Show folder',
      'Turn on tools',
      'Remove',
    ]);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Restart' }));
    await waitFor(() => expect(inputsOf('apps.start')).toEqual([{ id: 'stockroom' }]));
    await choose('Show folder');
    await waitFor(() => expect(inputsOf('external.openInFinder')).toEqual([FOLDER]));
    await choose('Remove');
    expect(await screen.findByText(/Its folder and data stay where they are/)).toBeInTheDocument();
  });

  it('cannot turn on the tools of an app that is not up', async () => {
    await renderPage({ ...runBy({ phase: 'starting' }), tools: 'off' });
    fireEvent.keyDown(screen.getByRole('button', { name: 'Stockroom options' }), { key: 'Enter' });
    const item = await screen.findByRole('menuitem', { name: 'Turn on tools' });
    expect(item).toHaveAttribute('aria-disabled', 'true');
  });

  it.each([
    ['none', null, [], ['Turn on tools', 'Add token', 'Change token']],
    ['needs_token', STOCKROOM.mcp, ['Add token'], ['Turn on tools', 'Change token']],
    ['off', STOCKROOM.mcp, ['Turn on tools', 'Change token'], ['Add token']],
    ['on', STOCKROOM.mcp, ['Change token'], ['Turn on tools', 'Add token']],
  ] as const)('with tools %s offers what applies', async (tools, mcp, offered, missing) => {
    await renderPage({ tools, mcp });
    fireEvent.keyDown(screen.getByRole('button', { name: 'Stockroom options' }), { key: 'Enter' });
    await screen.findByRole('menuitem', { name: 'Remove' });
    expect(screen.queryByRole('menuitem', { name: /Restart|Show folder/ })).toBeNull();
    for (const name of offered) expect(screen.getByRole('menuitem', { name })).toBeVisible();
    for (const name of missing) expect(screen.queryByRole('menuitem', { name })).toBeNull();
  });

  it('turns tools back on without asking for the token', async () => {
    await renderPage({ tools: 'off' });
    await choose('Turn on tools');
    await waitFor(() => expect(inputsOf('apps.connectTools')).toEqual([{ id: 'stockroom' }]));
  });

  it('keeps the token dialog open with the reason when the token is refused', async () => {
    failures.set('apps.connectTools', "That token doesn't look right.");
    await renderPage({ tools: 'needs_token' });
    await choose('Add token');
    const field = await screen.findByLabelText('Token');
    expect(field).toHaveAttribute('type', 'password');
    fireEvent.change(field, { target: { value: 'secret' } });
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("That token doesn't look right.");
    failures.clear();
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }));
    await waitFor(() => expect(screen.queryByLabelText('Token')).not.toBeInTheDocument());
    expect(inputsOf('apps.connectTools').at(-1)).toEqual({ id: 'stockroom', token: 'secret' });
  });

  it.each([
    ['Change token', 'dialog', 'Close'],
    ['Remove', 'alertdialog', 'Cancel'],
  ])(
    '%s names its dialog and gives the keyboard back to the menu button',
    async (item, role, close) => {
      await renderPage({ tools: 'on' });
      await choose(item);
      expect(await screen.findByRole(role)).toHaveAccessibleName(new RegExp(item));
      fireEvent.click(screen.getByRole('button', { name: close }));
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Stockroom options' })).toHaveFocus(),
      );
    },
  );

  it('says when a removed app left its token behind', async () => {
    tokenLeft = true;
    const onClose = await renderPage();
    await choose('Remove');
    fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(await findToast(/couldn't clear its saved token/)).toHaveAttribute(
      'data-type',
      'warning',
    );
  });

  it('removes the app only after asking, and says its data stays', async () => {
    const onClose = await renderPage();
    await choose('Remove');
    expect(await screen.findByText(/The app keeps its own data/)).toBeInTheDocument();
    expect(inputsOf('apps.remove')).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    await waitFor(() => expect(inputsOf('apps.remove')).toEqual([{ id: 'stockroom' }]));
  });

  it('says when an app could not be removed', async () => {
    failures.set('apps.remove', "We couldn't remove that app. Try again.");
    await renderPage();
    await choose('Remove');
    fireEvent.click(await screen.findByRole('button', { name: 'Remove' }));
    expect(await findToast("We couldn't remove that app. Try again.")).toHaveAttribute(
      'data-type',
      'error',
    );
  });
});
