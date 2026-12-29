// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import type { Operation } from '@trpc/client';
import { createStore, Provider } from 'jotai';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppDescription, FolderApp } from '../../../../shared/types/apps';
import { activeAppIdAtom, activeOverlayAtom } from '@/lib/atoms';
import { renderWithTrpc } from '@/lib/test-utils/render-with-trpc';
import { AddAppDialog } from '.';

// `lib/trpc` wires its ipc client at import time, so the preload bridge must exist first.
vi.hoisted(() => {
  Object.assign(globalThis, {
    electronTRPC: { onMessage: () => () => undefined, sendMessage: () => undefined },
  });
});

const STOCKROOM: AppDescription = {
  id: 'stockroom',
  name: 'Stockroom',
  description: 'Track phones <b>you</b> buy',
  origin: 'http://127.0.0.1:4321',
  page: '/',
  icon: null,
  mcp: { url: '/mcp', auth: 'bearer' },
};

const FOUND: FolderApp = {
  folder: '/Users/me/projects/stockroom',
  id: 'stockroom',
  name: 'Stockroom',
  description: 'Track phones <b>you</b> buy',
  commands: { setup: 'bun install', start: `bun run start ${'--flag '.repeat(60)}--last` },
};

type Answers = {
  app?: AppDescription;
  found?: FolderApp[];
  chosen?: FolderApp | null;
  failures?: Record<string, string>;
};

function renderDialog({ app = STOCKROOM, found = [], chosen = null, failures = {} }: Answers = {}) {
  const calls: Array<Pick<Operation, 'path' | 'input'>> = [];
  const onClose = vi.fn();
  const store = createStore();
  const answers = { found, held: Promise.resolve() };
  renderWithTrpc(
    <Provider store={store}>
      <AddAppDialog onClose={onClose} onCancelAutoFocus={() => undefined} />
    </Provider>,
    async ({ path, input }) => {
      calls.push({ path, input });
      if (failures[path]) throw new Error(failures[path]);
      if (path === 'apps.found') return answers.found;
      if (path === 'apps.chooseFolder') return chosen;
      await answers.held;
      return app;
    },
  );
  const inputsOf = (path: string) =>
    calls.filter((call) => call.path === path).map((call) => call.input);
  return { onClose, store, failures, answers, inputsOf, added: () => inputsOf('apps.add') };
}

const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

async function findApp(address = '127.0.0.1:4321/stock') {
  if (!screen.queryByLabelText('Address')) click('Use an address');
  fireEvent.change(screen.getByLabelText('Address'), { target: { value: address } });
  click('Find app');
}

function onPlatform(platform: string): void {
  vi.stubGlobal('desktopApi', { platform });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('adding an app from a folder', () => {
  it('asks once, showing every command in full as plain text, then opens its tab', async () => {
    const { onClose, store, inputsOf } = renderDialog({ found: [FOUND] });
    expect(screen.getByRole('status')).toHaveTextContent('Looking in your projects…');
    expect(screen.getByRole('button', { name: 'Choose a folder' })).toHaveFocus();
    fireEvent.click(await screen.findByRole('button', { name: /Stockroom/ }));

    expect(screen.getByRole('dialog')).toHaveAccessibleName('Add Stockroom?');
    expect(screen.getByText('Track phones <b>you</b> buy')).toBeInTheDocument();
    expect(screen.getByText(FOUND.folder)).toBeInTheDocument();
    expect(screen.getByText('bun install')).toBeInTheDocument();
    expect(screen.getByText(FOUND.commands.start)).toBeInTheDocument();
    expect(screen.getByText(/runs on this computer with the same access you have/)).toBeVisible();
    expect(screen.queryByText(/will work for it/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add app' })).not.toHaveFocus();
    expect(inputsOf('apps.addFolder')).toEqual([]);

    click('Add app');
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    const { folder, commands } = FOUND;
    expect(inputsOf('apps.addFolder')).toEqual([{ folder, commands }]);
    expect(store.get(activeOverlayAtom)).toBe('app');
    expect(store.get(activeAppIdAtom)).toBe('stockroom');
  });

  it('shows every site the bot would act on, and why, and sends back what it showed', async () => {
    const bot = {
      sites: ['https://www.example.com', 'https://shop.example.org'],
      why: 'Post your <b>listings</b>',
    };
    const { inputsOf } = renderDialog({ found: [{ ...FOUND, bot }] });
    fireEvent.click(await screen.findByRole('button', { name: /Stockroom/ }));
    expect(screen.getByRole('heading', { name: 'Pip will work for it' })).toBeVisible();
    for (const text of [...bot.sites, bot.why]) expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.getByText('Pip asks you before each job.')).toBeInTheDocument();
    click('Add app');
    const { folder, commands } = FOUND;
    await waitFor(() => expect(inputsOf('apps.addFolder')).toEqual([{ folder, commands, bot }]));
  });

  it('says in one line what the app will tell, and nothing of work without sites', async () => {
    const tells = { bought: 'You bought a phone', sold: 'You sold a phone' };
    const bot = { sites: [], why: 'Keep you posted', tells };
    const { inputsOf } = renderDialog({ found: [{ ...FOUND, bot }] });
    fireEvent.click(await screen.findByRole('button', { name: /Stockroom/ }));
    const line = 'Pip will tell you when Stockroom says: “You bought a phone”, “You sold a phone”.';
    expect(screen.getByText(line)).toBeInTheDocument();
    expect(screen.queryByText(/work for it|before each job/)).not.toBeInTheDocument();
    click('Add app');
    const { folder, commands } = FOUND;
    await waitFor(() => expect(inputsOf('apps.addFolder')).toEqual([{ folder, commands, bot }]));
  });

  it('says which pages the app will read, as whom, and why', async () => {
    const reads = ['https://www.example.com', 'http://shop.example.org'];
    const bot = { sites: [], why: 'Show you new listings', reads };
    const { inputsOf } = renderDialog({ found: [{ ...FOUND, bot }] });
    fireEvent.click(await screen.findByRole('button', { name: /Stockroom/ }));
    const line =
      'Read pages on www.example.com, http://shop.example.org in your browser, signed in as you';
    expect(screen.getByText(line)).toBeInTheDocument();
    expect(screen.getByText(bot.why)).toBeInTheDocument();
    expect(screen.queryByText(/work for it|before each job|stays off/)).not.toBeInTheDocument();
    click('Add app');
    const { folder, commands } = FOUND;
    await waitFor(() => expect(inputsOf('apps.addFolder')).toEqual([{ folder, commands, bot }]));
  });

  it('leaves out the setup line for an app that has none', async () => {
    renderDialog({ found: [{ ...FOUND, commands: { setup: null, start: 'node .' } }] });
    fireEvent.click(await screen.findByRole('button', { name: /Stockroom/ }));
    expect(screen.getByText('To start it')).toBeInTheDocument();
    expect(screen.queryByText('To set it up')).not.toBeInTheDocument();
  });

  it('says why it was refused, and reads the folder again on the way back', async () => {
    const message = "This app's commands just changed. Check them again.";
    const { answers, onClose } = renderDialog({
      found: [FOUND],
      failures: { 'apps.addFolder': message },
    });
    fireEvent.click(await screen.findByRole('button', { name: /Stockroom/ }));
    click('Add app');
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(onClose).not.toHaveBeenCalled();

    answers.found = [{ ...FOUND, commands: { setup: null, start: 'node changed.js' } }];
    click('Back');
    await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument());
    fireEvent.click(await screen.findByRole('button', { name: /Stockroom/ }));
    expect(screen.getByText('node changed.js')).toBeInTheDocument();
  });

  it('takes a folder the user picks, and stays put when they cancel', async () => {
    renderDialog({ chosen: FOUND });
    expect(await screen.findByText('No new apps in your projects.')).toBeInTheDocument();
    click('Choose a folder');
    expect(await screen.findByRole('dialog', { name: 'Add Stockroom?' })).toBeInTheDocument();
    cleanup();

    const { inputsOf } = renderDialog({ chosen: null });
    click('Choose a folder');
    await waitFor(() => expect(inputsOf('apps.chooseFolder')).toHaveLength(1));
    expect(screen.getByRole('dialog')).toHaveAccessibleName('Add app');
  });

  it('says when the picked folder has no app in it', async () => {
    const message = "Frink can't run the app in that folder.";
    renderDialog({ failures: { 'apps.chooseFolder': message } });
    click('Choose a folder');
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
  });

  it('stays open until the app is added', async () => {
    const { answers, onClose } = renderDialog({ found: [FOUND] });
    fireEvent.click(await screen.findByRole('button', { name: /Stockroom/ }));
    let finish = (): void => undefined;
    answers.held = new Promise((resolve) => (finish = resolve));
    click('Add app');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Back' })).toBeDisabled());
    click('Close');
    expect(onClose).not.toHaveBeenCalled();
    finish();
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  });
});

describe('adding an app by address', () => {
  it('is the only way on Windows, and one of the ways elsewhere', () => {
    onPlatform('win32');
    const { inputsOf } = renderDialog();
    expect(screen.getByLabelText('Address')).toHaveFocus();
    expect(screen.queryByRole('button', { name: 'Back' })).not.toBeInTheDocument();
    expect(inputsOf('apps.found')).toEqual([]);
    cleanup();

    onPlatform('darwin');
    renderDialog();
    click('Use an address');
    click('Back');
    expect(screen.getByRole('button', { name: 'Choose a folder' })).toBeInTheDocument();
  });

  it('says what is wrong with the address and lets the user try again', async () => {
    const { failures } = renderDialog({
      failures: { 'apps.preview': "We couldn't find an app." },
    });
    click('Use an address');
    expect(screen.getByRole('button', { name: 'Find app' })).toBeDisabled();
    await findApp();
    expect(await screen.findByRole('alert')).toHaveTextContent("We couldn't find an app.");
    delete failures['apps.preview'];
    await findApp();
    expect(await screen.findByText('Stockroom')).toBeInTheDocument();
  });

  it('shows what the app says as plain text, then adds it with its token and opens it', async () => {
    const { onClose, store, added } = renderDialog();
    await findApp();
    expect(await screen.findByText('Track phones <b>you</b> buy')).toBeInTheDocument();
    expect(screen.getByText('http://127.0.0.1:4321')).toBeInTheDocument();
    const add = screen.getByRole('button', { name: 'Add app' });
    expect(add).toBeDisabled();
    const token = screen.getByLabelText('Token');
    expect(token).toHaveAttribute('type', 'password');
    expect(token).toHaveFocus();
    fireEvent.change(token, { target: { value: 'secret' } });
    fireEvent.click(add);
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(added()).toEqual([{ address: STOCKROOM.origin, token: 'secret' }]);
    expect(store.get(activeOverlayAtom)).toBe('app');
    expect(store.get(activeAppIdAtom)).toBe('stockroom');
  });

  it('skips the token by leaving it out, even when one was typed', async () => {
    const { onClose, added } = renderDialog();
    await findApp();
    fireEvent.change(await screen.findByLabelText('Token'), { target: { value: 'half' } });
    fireEvent.click(screen.getByRole('button', { name: 'Skip for now' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledOnce());
    expect(added()).toEqual([{ address: STOCKROOM.origin }]);
  });

  it('asks for no token when the app wants none', async () => {
    renderDialog({ app: { ...STOCKROOM, mcp: null } });
    await findApp();
    const add = await screen.findByRole('button', { name: 'Add app' });
    expect(add).toBeEnabled();
    expect(add).toHaveFocus();
    expect(screen.queryByLabelText('Token')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Skip for now' })).not.toBeInTheDocument();
  });

  it('keeps the dialog open when adding fails, and forgets the token on the way back', async () => {
    const { onClose, store } = renderDialog({ failures: { 'apps.add': "We couldn't connect." } });
    await findApp();
    fireEvent.change(await screen.findByLabelText('Token'), { target: { value: 'wrong' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add app' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("We couldn't connect.");
    expect(onClose).not.toHaveBeenCalled();
    expect(store.get(activeOverlayAtom)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByLabelText('Address')).toHaveValue('127.0.0.1:4321/stock');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Find app' }));
    expect(await screen.findByLabelText('Token')).toHaveValue('');
  });
});
