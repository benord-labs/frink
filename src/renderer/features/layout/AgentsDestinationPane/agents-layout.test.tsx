// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Provider } from 'jotai';
import { afterEach, expect, it, vi } from 'vitest';
import type { AppListItem } from '../../../../shared/types/apps';
import { appStore } from '@/lib/jotai-store';
import { renderWithTrpc } from '@/lib/test-utils/render-with-trpc';
import { AgentsLayout } from '../agents-layout';

// `lib/trpc` wires its ipc client at import time, so the preload bridge must exist first.
vi.hoisted(() => {
  Object.assign(globalThis, {
    electronTRPC: { onMessage: () => () => undefined, sendMessage: () => undefined },
  });
});

const STOCKROOM: AppListItem = {
  id: 'stockroom',
  name: 'Stockroom',
  description: '',
  origin: 'http://127.0.0.1:4321',
  page: '/',
  icon: null,
  mcp: null,
  tools: 'none',
  local: { folder: '/apps/stockroom', state: { phase: 'stopped', message: 'It stopped.' } },
};

afterEach(cleanup);

it('goes from a chat to an app and on to a new chat with the keyboard alone', async () => {
  const user = userEvent.setup();
  renderWithTrpc(
    <Provider store={appStore}>
      <AgentsLayout />
    </Provider>,
    async ({ path }) => {
      if (path === 'apps.list') return [STOCKROOM];
      return path.includes('list') || path === 'brief.needs' ? [] : null;
    },
  );
  await user.keyboard('{Control>}k{/Control}');
  const box = await screen.findByPlaceholderText('Search chats, apps and settings');
  await user.type(box, 'stock');
  await screen.findByRole('menuitem', { name: /Stockroom/ });
  await user.keyboard('{Enter}');
  expect(await screen.findByRole('main', { name: 'Stockroom' })).toBeInTheDocument();

  await user.keyboard('{Control>}k{/Control}');
  await user.type(
    await screen.findByPlaceholderText('Search chats, apps and settings'),
    'new chat{Enter}',
  );
  await waitFor(() => expect(screen.queryByRole('main', { name: 'Stockroom' })).toBeNull());
});
