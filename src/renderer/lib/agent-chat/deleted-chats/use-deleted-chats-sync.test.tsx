// @vitest-environment happy-dom
import { act, cleanup, waitFor } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import { afterEach, expect, it, vi } from 'vitest';
import { splitViewAtom } from '@/lib/atoms';
import { renderWithTrpc } from '@/lib/test-utils/render-with-trpc';
import { trpc } from '@/lib/trpc';
import { useDeletedChatsSync } from './use-deleted-chats-sync';

vi.hoisted(() => {
  Object.assign(globalThis, {
    electronTRPC: { onMessage: () => () => undefined, sendMessage: () => undefined },
  });
});

function Sync() {
  useDeletedChatsSync();
  trpc.chats.list.useQuery({});
  return null;
}

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, 'desktopApi');
});

it('empties the pane of a deleted chat and reads the chats again', async () => {
  const listeners = new Map<string, (data: { chatId: string }) => void>();
  const on = (channel: string, listener: (data: { chatId: string }) => void) => {
    listeners.set(channel, listener);
    return () => undefined;
  };
  Object.assign(window, { desktopApi: { on } });
  const store = createStore();
  store.set(splitViewAtom, (view) => ({ ...view, chatIds: ['a', 'b'], ratios: [50, 50] }));
  const read = vi.fn(async () => []);
  renderWithTrpc(
    <Provider store={store}>
      <Sync />
    </Provider>,
    read,
  );
  await waitFor(() => expect(read).toHaveBeenCalledOnce());

  act(() => listeners.get('chats:deleted')?.({ chatId: 'a' }));

  expect(store.get(splitViewAtom).chatIds).toEqual([null, 'b']);
  await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
});
