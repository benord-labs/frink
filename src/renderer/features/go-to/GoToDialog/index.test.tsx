// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Operation } from '@trpc/client';
import { createStore, Provider } from 'jotai';
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppListItem, AppRunState, FolderApp } from '../../../../shared/types/apps';
import {
  activeAppIdAtom,
  activeOverlayAtom,
  agentsSettingsDialogActiveTabAtom,
  agentsSettingsDialogOpenAtom,
  flowEditorDirtyAtom,
  flowsSelectedFlowIdAtom,
  hideFlowChatsAtom,
} from '@/lib/atoms';
import { appFocusRequestAtom, goToOpenAtom } from '@/lib/atoms/agent-navigation-atoms';
import { BOT_HOME } from '@/lib/test-utils/bot-home';
import { renderWithTrpc } from '@/lib/test-utils/render-with-trpc';
import { GoToDialog } from '..';

// `lib/trpc` wires its ipc client at import time, so the preload bridge must exist first.
vi.hoisted(() => {
  Object.assign(globalThis, {
    electronTRPC: { onMessage: () => () => undefined, sendMessage: () => undefined },
  });
});

function app(name: string, state: AppRunState): AppListItem {
  const id = name.toLowerCase();
  const local = { folder: `/apps/${id}`, state };
  const origin = 'http://127.0.0.1:4321';
  return {
    id,
    name,
    description: '',
    origin,
    page: '/',
    icon: null,
    mcp: null,
    tools: 'none',
    local,
  };
}
type Chat = Record<'id' | 'name', string> & Record<'projectId' | 'taskId', string | null>;
const chat = (id: string, name: string, projectId: string | null = null): Chat => ({
  id,
  name,
  projectId,
  taskId: null,
});
const project = (id: string, name: string) => ({
  id,
  name,
  path: `/code/${id}`,
  gitProvider: null,
  gitOwner: null,
});
const need = (chatId: string, name: string, title: string) => ({
  key: `ask:${chatId}`,
  chat: name,
  chatId,
  title,
  target: { chatId, subChatId: `${chatId}-1` },
});

const LONG_NAME = 'A chat with a very long name '.repeat(20).trim();
/** The app Add app finds in one of the projects. */
const FOUND: FolderApp = {
  folder: '/code/planner',
  id: 'planner',
  name: 'Planner',
  description: '',
  commands: { setup: null, start: 'node .' },
};
const answers = {
  'brief.needs': [need('c1', 'Pricing page', 'Should I merge it?')],
  'chats.list': [
    chat('c1', 'Pricing page', 'shop'),
    chat('here', 'The one on screen'),
    chat('c2', 'Restock alerts', 'shop'),
    { ...chat('c3', 'Nightly report'), taskId: 'task' },
    chat('c4', LONG_NAME),
  ],
  'projects.list': [project('shop', 'Webshop'), project('bottles', 'Bottle shop')],
  'apps.found': [FOUND],
  'apps.addFolder': { id: FOUND.id },
  'apps.list': [
    app('Stockroom', { phase: 'running' }),
    app('Notes', { phase: 'stopped', message: 'Notes stopped.' }),
  ],
};
const asked = new Set<string>();

const routes = {
  currentChatId: 'here',
  hasFiles: true,
  openTarget: vi.fn(),
  startChat: vi.fn(),
  runAction: vi.fn(),
};

/** What the bot goes by. */
let botName = 'Pip';
/** What main was told to make. */
const made = vi.fn();

/** Holds back what needs the person, which can take main a moment. */
let needsReady: Promise<void> = Promise.resolve();
let projectsReady: Promise<void> = Promise.resolve();

async function answer({ path, input }: Operation) {
  asked.add(path);
  if (path === 'projects.createFolder') made(input);
  if (path === 'bot.summaryLive') {
    return { ...BOT_HOME, profile: { ...BOT_HOME.profile, name: botName } };
  }
  if (path === 'brief.needs') await needsReady;
  if (path === 'projects.list') await projectsReady;
  return Object.entries(answers).find(([name]) => name === path)?.[1] ?? null;
}

async function openBox(prepare: (store: ReturnType<typeof createStore>) => void = () => {}) {
  const store = createStore();
  prepare(store);
  renderWithTrpc(
    <Provider store={store}>
      <input aria-label="Message" defaultValue="Half a message" />
      <GoToDialog {...routes} />
    </Provider>,
    answer,
  );
  const message = screen.getByRole<HTMLInputElement>('textbox', { name: 'Message' });
  message.focus();
  message.setSelectionRange(4, 4);
  act(() => store.set(goToOpenAtom, true));
  await screen.findByText('Pricing page');
  return { store, message, user: userEvent.setup() };
}

/** What the box lists, as [heading, ...rows]. */
const listed = () =>
  [...screen.getByRole('menu').querySelectorAll<HTMLElement>('.overflow-hidden')]
    .map((group) => ({ group, rows: within(group).queryAllByRole('menuitem') }))
    .filter(({ rows }) => rows.length > 0)
    .map(({ group, rows }) => [
      group.firstElementChild?.textContent,
      ...rows.map((row) => row.title),
    ]);
const isClosed = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

beforeEach(() => {
  localStorage.clear();
  asked.clear();
  botName = 'Pip';
  vi.clearAllMocks();
});
afterEach(cleanup);

describe('with nothing typed', () => {
  it('lists what needs you, then your last chats, without the ones already shown', async () => {
    await openBox();
    expect(listed()).toEqual([
      ['Needs you', 'Pricing page'],
      ['Recent chats', 'Restock alerts', 'Nightly report', LONG_NAME],
    ]);
    expect(screen.getByText('Should I merge it?')).toBeInTheDocument();
    // Opening the brief itself can start a model, so the box never reads it.
    expect(asked).not.toContain('brief.get');
  });

  it('leaves out Flow chats while the sidebar hides them, and still finds them by name', async () => {
    const { user } = await openBox((store) => store.set(hideFlowChatsAtom, true));
    expect(listed()[1]).toEqual(['Recent chats', 'Restock alerts', LONG_NAME]);
    await user.keyboard('nightly');
    expect(listed()[0]).toEqual(['Chats', 'Nightly report']);
  });

  it('opens what a chat asked with Enter, and the chat below it with the arrow keys', async () => {
    const { store, user } = await openBox();
    await user.keyboard('{Enter}');
    await waitFor(() =>
      expect(routes.openTarget).toHaveBeenCalledWith({ chatId: 'c1', subChatId: 'c1-1' }),
    );
    act(() => store.set(goToOpenAtom, true));
    await screen.findByText('Pricing page');
    await user.keyboard('{ArrowDown}{Enter}');
    await waitFor(() => expect(routes.openTarget).toHaveBeenLastCalledWith({ chatId: 'c2' }));
  });
});

it('takes the top row with Enter even when what needs you arrives last', async () => {
  let arrive = () => {};
  needsReady = new Promise((resolve) => (arrive = resolve));
  const { user } = await openBox();
  await screen.findByText('Recent chats');
  arrive();
  await screen.findByText('Should I merge it?');
  await user.keyboard('{Enter}');
  await waitFor(() =>
    expect(routes.openTarget).toHaveBeenCalledWith({ chatId: 'c1', subChatId: 'c1-1' }),
  );
});

describe('typing', () => {
  it('opens an app from its first letters, ahead of chats that match as well', async () => {
    const { store, user } = await openBox();
    await user.keyboard('st{Enter}');
    await isClosed();
    await waitFor(() => expect(store.get(activeOverlayAtom)).toBe('app'));
    expect(store.get(activeAppIdAtom)).toBe('stockroom');
  });

  it('says when an app is not running, and opens its page all the same', async () => {
    const { store, user } = await openBox();
    await user.keyboard('notes');
    expect(screen.getByRole('menuitem', { name: /Notes/ })).toHaveTextContent('Not running');
    await user.keyboard('{Enter}');
    await waitFor(() => expect(store.get(activeAppIdAtom)).toBe('notes'));
  });

  it("finds a setting by another word for it, and a page's own sub-page", async () => {
    const { store, user } = await openBox();
    await user.keyboard('dark mode{Enter}');
    await waitFor(() => expect(store.get(agentsSettingsDialogActiveTabAtom)).toBe('appearance'));
    expect(store.get(agentsSettingsDialogOpenAtom)).toBe(true);
    act(() => store.set(goToOpenAtom, true));
    await user.keyboard('mcp{Enter}');
    await waitFor(() => expect(store.get(agentsSettingsDialogActiveTabAtom)).toBe('mcp'));
  });

  it('starts a chat in a project, runs an action and opens a page', async () => {
    const { store, user } = await openBox();
    await user.keyboard('webshop{Enter}');
    await waitFor(() => expect(routes.startChat).toHaveBeenCalledWith({ projectId: 'shop' }));
    act(() => store.set(goToOpenAtom, true));
    await user.keyboard('browse{Enter}');
    await waitFor(() => expect(routes.runAction).toHaveBeenCalledWith('toggle-files'));
    act(() => store.set(goToOpenAtom, true));
    await user.keyboard('work q{Enter}');
    await waitFor(() => expect(store.get(activeOverlayAtom)).toBe('workqueue'));
  });

  it('leaves the page in front of the chat for what an action opens there', async () => {
    const { store, user } = await openBox((s) => s.set(activeOverlayAtom, 'settings'));
    await user.keyboard('search files{Enter}');
    await waitFor(() => expect(routes.runAction).toHaveBeenCalledWith('file-search'));
    expect(store.get(activeOverlayAtom)).toBeNull();
  });

  it('says nothing matches only once the projects are there to look through', async () => {
    let ready = () => {};
    projectsReady = new Promise((resolve) => {
      ready = resolve;
    });
    const { user } = await openBox();
    await user.keyboard('bottle');
    expect(await screen.findByText('Looking…')).toBeVisible();
    act(() => ready());
    await waitFor(() => expect(listed()).toEqual([['Projects', 'Bottle shop']]));
  });

  it('offers to start a chat with words that match nothing, and sends nothing', async () => {
    const { user } = await openBox();
    await user.keyboard('zebra crossing ');
    expect(listed()).toEqual([['No matches', 'Start a chat with this']]);
    await user.keyboard('{Enter}');
    await waitFor(() =>
      expect(routes.startChat).toHaveBeenCalledWith({ prompt: 'zebra crossing' }),
    );
  });

  it('never lists a way to stop, archive or delete something', async () => {
    const { user } = await openBox();
    for (const word of ['stop', 'archive', 'delete']) {
      await user.clear(screen.getByPlaceholderText('Search chats, apps and settings'));
      await user.keyboard(word);
      expect(listed().map(([heading]) => heading)).not.toContain('Actions');
    }
  });
});

describe('the bot', () => {
  it.each(['pip', 'bot'])('opens its chat when "%s" is typed', async (word) => {
    const { user } = await openBox();
    await user.keyboard(`${word}{Enter}`);
    await waitFor(() => expect(routes.openTarget).toHaveBeenCalledWith({ view: 'bot' }));
  });

  it('goes by the name it was given, and no longer by the old one', async () => {
    botName = 'Olive';
    const { user } = await openBox();
    await user.keyboard('pip');
    expect(listed()).toEqual([['No matches', 'Start a chat with this']]);
    await user.clear(screen.getByPlaceholderText('Search chats, apps and settings'));
    await user.keyboard('olive');
    expect(listed()).toEqual([['Your bot', 'Olive']]);
  });
});

describe('adding something', () => {
  it('opens Add app, and gives the keyboard back when it is cancelled', async () => {
    const { message, user } = await openBox();
    await user.keyboard('add app{Enter}');
    await screen.findByRole('dialog', { name: 'Add app' });
    await user.keyboard('{Escape}');
    await isClosed();
    await waitFor(() => expect(message).toHaveFocus());
  });

  it('makes a folder by its name, then gives the keyboard back', async () => {
    const { message, user } = await openBox();
    await user.keyboard('new folder{Enter}');
    await screen.findByRole('dialog', { name: 'Create new folder' });
    await waitFor(() => expect(screen.getByPlaceholderText('Folder name')).toHaveFocus());
    await user.keyboard('Repairs{Enter}');
    await waitFor(() => expect(made).toHaveBeenCalledExactlyOnceWith({ name: 'Repairs' }));
    await isClosed();
    await waitFor(() => expect(message).toHaveFocus());
  });

  it('takes an Enter that picks a word as part of the name, and says when it fails', async () => {
    const failed = vi.spyOn(toast, 'error');
    made.mockImplementationOnce(() => {
      throw new Error('The disk is full.');
    });
    const { user } = await openBox();
    await user.keyboard('new folder{Enter}');
    const name = await screen.findByPlaceholderText('Folder name');
    await user.type(name, '修理');
    fireEvent.keyDown(name, { key: 'Enter', isComposing: true });
    expect(made).not.toHaveBeenCalled();
    await user.type(name, '{Enter}');
    await waitFor(() =>
      expect(failed).toHaveBeenCalledWith('Could not make the folder', {
        description: 'The disk is full.',
      }),
    );
    expect(name).toHaveValue('修理');
  });

  it('makes nothing when it is cancelled, and leaves an edited flow open behind it', async () => {
    const { store, user } = await openBox((s) => {
      s.set(activeOverlayAtom, 'flows');
      s.set(flowsSelectedFlowIdAtom, 'flow');
      s.set(flowEditorDirtyAtom, true);
    });
    await user.keyboard('new folder{Enter}');
    await screen.findByRole('dialog', { name: 'Create new folder' });
    await user.keyboard('Rep{Escape}');
    await isClosed();
    expect(made).not.toHaveBeenCalled();
    expect(store.get(flowsSelectedFlowIdAtom)).toBe('flow');
  });
});

describe('Add app over an open flow', () => {
  const addApp = async (isDirty: boolean) => {
    const box = await openBox((s) => {
      s.set(activeOverlayAtom, 'flows');
      s.set(flowsSelectedFlowIdAtom, 'flow');
      s.set(flowEditorDirtyAtom, isDirty);
    });
    await box.user.keyboard('add app{Enter}');
    await screen.findByRole('dialog', { name: 'Add app' });
    const pick = async () => {
      await box.user.click(await screen.findByRole('button', { name: /Planner/ }));
      await box.user.click(screen.getByRole('button', { name: 'Add app' }));
    };
    return { ...box, pick };
  };

  it('keeps the flow open when it is cancelled', async () => {
    const { store, user } = await addApp(false);
    await user.keyboard('{Escape}');
    await isClosed();
    expect(store.get(flowsSelectedFlowIdAtom)).toBe('flow');
    expect(store.get(activeOverlayAtom)).toBe('flows');
  });

  it('leaves the flow for the app once it is added', async () => {
    const { store, pick } = await addApp(false);
    await pick();
    await waitFor(() => expect(store.get(activeAppIdAtom)).toBe('planner'));
    expect(store.get(activeOverlayAtom)).toBe('app');
    expect(store.get(flowsSelectedFlowIdAtom)).toBeNull();
  });

  it('asks before it leaves unsaved changes, and stays when told to', async () => {
    const { store, message, user, pick } = await addApp(true);
    await pick();
    await screen.findByText('Leave the flow editor?');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(message).toHaveFocus());
    expect(asked).toContain('apps.addFolder');
    expect(store.get(flowsSelectedFlowIdAtom)).toBe('flow');
    expect(store.get(activeAppIdAtom)).toBeNull();
  });
});

describe('closing', () => {
  it('puts the cursor back where it was on Escape', async () => {
    const { message, user } = await openBox();
    expect(screen.getByPlaceholderText('Search chats, apps and settings')).toHaveFocus();
    await user.keyboard('{Escape}');
    await isClosed();
    await waitFor(() => expect(message).toHaveFocus());
    expect(message.selectionStart).toBe(4);
  });

  it("gives an app's page the keyboard again", async () => {
    const { store, user } = await openBox((s) => s.set(activeOverlayAtom, 'app'));
    await user.keyboard('{Escape}');
    await waitFor(() => expect(store.get(appFocusRequestAtom)).toBe(1));
  });
});

describe('over a flow with unsaved changes', () => {
  const editing = (store: ReturnType<typeof createStore>) => {
    store.set(activeOverlayAtom, 'flows');
    store.set(flowsSelectedFlowIdAtom, 'flow');
    store.set(flowEditorDirtyAtom, true);
  };

  it('asks before leaving it, and stays when told to', async () => {
    const { store, message, user } = await openBox(editing);
    await user.keyboard('{Enter}');
    await screen.findByText('Leave the flow editor?');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(message).toHaveFocus());
    expect(routes.openTarget).not.toHaveBeenCalled();
    expect(store.get(flowsSelectedFlowIdAtom)).toBe('flow');
  });

  it('leaves once told to, and opens Settings in front without asking', async () => {
    const { store, user } = await openBox(editing);
    await user.keyboard('appearance{Enter}');
    await waitFor(() => expect(store.get(activeOverlayAtom)).toBe('settings'));
    expect(store.get(flowsSelectedFlowIdAtom)).toBe('flow');
    act(() => store.set(goToOpenAtom, true));
    await user.keyboard('restock{Enter}');
    await user.click(await screen.findByRole('button', { name: 'Leave' }));
    expect(routes.openTarget).toHaveBeenCalledWith({ chatId: 'c2' });
    expect(store.get(flowsSelectedFlowIdAtom)).toBeNull();
    expect(store.get(flowEditorDirtyAtom)).toBe(false);
  });
});
