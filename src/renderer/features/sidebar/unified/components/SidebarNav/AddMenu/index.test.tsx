// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { renderWithTrpc } from '@/lib/test-utils/render-with-trpc';
import { AddMenu } from '.';

// `lib/trpc` wires its ipc client at import time, so the preload bridge must exist first.
vi.hoisted(() => {
  Object.assign(globalThis, {
    electronTRPC: { onMessage: () => () => undefined, sendMessage: () => undefined },
  });
});

const commands = { setup: null, start: 'node .' };
const FOUND = { folder: '/apps/notes', id: 'notes', name: 'Notes', description: '', commands };

async function openMenu(props: Partial<ComponentProps<typeof AddMenu>> = {}) {
  const user = userEvent.setup();
  const handlers = { onNewFolder: vi.fn(), onAddSplitPane: vi.fn() };
  renderWithTrpc(
    <AddMenu isSplitActive={false} canAddSplitPane {...handlers} {...props} />,
    async ({ path }) => {
      if (path === 'apps.found') return [FOUND];
      return path === 'apps.addFolder' ? { ...FOUND, local: null } : [];
    },
  );
  const plus = screen.getByRole('button', { name: 'Add' });
  await user.click(plus);
  const choose = (name: RegExp) => user.click(screen.getByRole('menuitem', { name }));
  return { user, plus, choose, ...handlers };
}

afterEach(cleanup);

it('adds a folder or a split pane, and says so differently once the window is split', async () => {
  const { user, plus, choose, onNewFolder, onAddSplitPane } = await openMenu();
  await choose(/^New Folder/);
  expect(onNewFolder).toHaveBeenCalledOnce();
  await user.click(plus);
  await choose(/^Split view/);
  expect(onAddSplitPane).toHaveBeenCalledOnce();

  cleanup();
  await openMenu({ isSplitActive: true, canAddSplitPane: false });
  expect(screen.getByRole('menuitem', { name: /^Add Pane/ })).toHaveAttribute('data-disabled');
});

it('opens the Add app step, and has the keyboard again when it is cancelled', async () => {
  const { user, plus, choose } = await openMenu();
  await choose(/^Add app/);
  await screen.findByRole('dialog', { name: 'Add app' });
  await user.keyboard('{Escape}');
  await waitFor(() => expect(plus).toHaveFocus());
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

it('leaves the keyboard to the tab of an app that was added', async () => {
  const { user, choose } = await openMenu();
  await choose(/^Add app/);
  await user.click(await screen.findByRole('button', { name: /Notes/ }));
  await user.click(screen.getByRole('button', { name: 'Add app' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
  // The dialog hands the keyboard back just after it is gone.
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(document.body).toHaveFocus();
});
