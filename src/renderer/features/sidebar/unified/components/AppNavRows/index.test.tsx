// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import { afterEach, expect, it, vi } from 'vitest';
import type { AppListItem, AppRunState } from '../../../../../../shared/types/apps';
import { activeAppIdAtom, activeOverlayAtom } from '@/lib/atoms';
import { renderWithTrpc } from '@/lib/test-utils/render-with-trpc';
import { AppNavRows } from '.';

// `lib/trpc` wires its ipc client at import time, so the preload bridge must exist first.
vi.hoisted(() => {
  Object.assign(globalThis, {
    electronTRPC: { onMessage: () => () => undefined, sendMessage: () => undefined },
  });
});

function app(id: string, name: string, icon: string | null = null): AppListItem {
  const origin = 'http://127.0.0.1:4321';
  const tools = 'none';
  return { id, name, description: '', origin, page: '/', icon, mcp: null, tools, local: null };
}

function localApp(id: string, name: string, state: AppRunState): AppListItem {
  return { ...app(id, name), local: { folder: `/apps/${id}`, state } };
}

function renderRows(apps: AppListItem[]) {
  const store = createStore();
  renderWithTrpc(
    <Provider store={store}>
      <AppNavRows />
    </Provider>,
    async () => apps,
  );
  return store;
}

afterEach(cleanup);

it('gives each app a tab with its icon, and marks the open one', async () => {
  const icon = 'data:image/png;base64,AAAA';
  const store = renderRows([app('stockroom', 'Stockroom', icon), app('notes', 'Notes')]);
  const stockroom = await screen.findByRole('button', { name: 'Stockroom' });
  expect(stockroom.querySelector('img')).toHaveAttribute('src', icon);
  expect(stockroom).not.toHaveAttribute('aria-current');

  fireEvent.click(stockroom);
  expect(store.get(activeOverlayAtom)).toBe('app');
  expect(store.get(activeAppIdAtom)).toBe('stockroom');
  expect(stockroom).toHaveAttribute('aria-current', 'page');
  expect(screen.getByRole('button', { name: 'Notes' })).not.toHaveAttribute('aria-current');
});

it('marks only the apps that need the user', async () => {
  renderRows([
    localApp('up', 'Up', { phase: 'running' }),
    localApp('new', 'New', { phase: 'setting_up' }),
    localApp('down', 'Down', { phase: 'stopped', message: 'Down stopped.' }),
    localApp('edited', 'Edited', { phase: 'changed', commands: { setup: null, start: 'x' } }),
  ]);
  expect(await screen.findByRole('img', { name: "Down isn't running" })).toBeInTheDocument();
  expect(screen.getByRole('img', { name: 'Edited needs your OK' })).toBeInTheDocument();
  expect(screen.getAllByRole('img')).toHaveLength(2);
});

it('reads the apps again when main says something changed', async () => {
  let state: AppRunState = { phase: 'starting' };
  let change = (): void => undefined;
  const changed = new Promise<void>((resolve) => (change = resolve));
  renderWithTrpc(<AppNavRows />, async ({ path }) =>
    path === 'apps.changed' ? changed : [localApp('stockroom', 'Stockroom', state)],
  );
  await screen.findByRole('button', { name: 'Stockroom' });
  state = { phase: 'stopped', message: 'Stockroom keeps stopping.' };
  change();
  expect(await screen.findByRole('img', { name: "Stockroom isn't running" })).toBeInTheDocument();
});

it('opens the Add app step, and has the keyboard again when it is cancelled', async () => {
  renderRows([]);
  const row = screen.getByRole('button', { name: 'Add app' });
  fireEvent.click(row);
  fireEvent.keyDown(await screen.findByRole('dialog', { name: 'Add app' }), { key: 'Escape' });
  await waitFor(() => expect(row).toHaveFocus());
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

it('leaves the keyboard to the tab of an app that was added', async () => {
  const commands = { setup: null, start: 'node .' };
  const found = { folder: '/apps/notes', id: 'notes', name: 'Notes', description: '', commands };
  renderWithTrpc(<AppNavRows />, async ({ path }) => {
    if (path === 'apps.found') return [found];
    return path === 'apps.addFolder' ? app('notes', 'Notes') : [];
  });
  const row = screen.getByRole('button', { name: 'Add app' });
  fireEvent.click(row);
  fireEvent.click(await screen.findByRole('button', { name: /Notes/ }));
  fireEvent.click(screen.getByRole('button', { name: 'Add app' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  // The dialog hands the keyboard back just after it is gone.
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(document.body).toHaveFocus();
});
