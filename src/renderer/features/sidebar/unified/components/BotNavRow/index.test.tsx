// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import { afterEach, expect, it, vi } from 'vitest';
import type { BotJob, BotJobState } from '../../../../../../shared/types/bot';
import { activeOverlayAtom } from '@/lib/atoms';
import { renderWithTrpc } from '@/lib/test-utils/render-with-trpc';
import { BotNavRow } from '.';

// `lib/trpc` wires its ipc client at import time, so the preload bridge must exist first.
vi.hoisted(() => {
  Object.assign(globalThis, {
    electronTRPC: { onMessage: () => () => undefined, sendMessage: () => undefined },
  });
});

const job = (state: BotJobState): BotJob => ({
  id: state,
  from: { kind: 'app', appId: 'stockroom', name: 'Stockroom' },
  title: 'List a phone',
  state,
  summary: null,
  question: null,
  ask: null,
  createdAt: 1,
  startedAt: null,
  endedAt: null,
  subChatId: null,
});

let states: BotJobState[] = [];
let changed: Promise<void> = Promise.resolve();

function renderRow() {
  const store = createStore();
  renderWithTrpc(
    <Provider store={store}>
      <BotNavRow />
    </Provider>,
    async ({ path }) =>
      path === 'bot.changed'
        ? changed
        : { paused: false, memory: '', jobs: states.map(job), routines: [], apps: [] },
  );
  return store;
}

afterEach(cleanup);

it('opens the Bot page and marks itself as the open one', () => {
  const store = renderRow();
  const row = screen.getByRole('button', { name: 'Bot' });
  expect(row).not.toHaveAttribute('aria-current');
  fireEvent.click(row);
  expect(store.get(activeOverlayAtom)).toBe('bot');
  expect(row).toHaveAttribute('aria-current', 'page');
});

it('counts only the jobs that wait for the owner, and again when main says so', async () => {
  let change = (): void => undefined;
  changed = new Promise((resolve) => (change = resolve));
  states = ['running', 'waiting', 'needs_you', 'failed', 'done'];
  renderRow();
  const row = await screen.findByRole('button', { name: 'Bot, 2 waiting for you' });
  expect(row).toHaveTextContent('2');
  states = ['running', 'done'];
  change();
  expect(await screen.findByRole('button', { name: 'Bot' })).not.toHaveTextContent('2');
});
