// @vitest-environment happy-dom
import { cleanup, waitFor } from '@testing-library/react';
import { useAtomValue } from 'jotai';
import { afterEach, expect, it, vi } from 'vitest';
import { renderWithTrpc } from '@/lib/test-utils/render-with-trpc';
import { prWatchesByChatAtom } from './store';
import { usePrWatchesSync } from './use-pr-watches-sync';

vi.hoisted(() => {
  Object.assign(globalThis, {
    electronTRPC: { onMessage: () => () => undefined, sendMessage: () => undefined },
  });
});

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, 'desktopApi');
});

function WatchedChats() {
  usePrWatchesSync();
  return <output>{[...useAtomValue(prWatchesByChatAtom).keys()].join(' ')}</output>;
}

it('shows the watched chats, and reads them again when main reports a change', async () => {
  const listeners = new Map<string, () => void>();
  Object.assign(window, {
    desktopApi: {
      on: (channel: string, listener: () => void) => {
        listeners.set(channel, listener);
        return () => listeners.delete(channel);
      },
    },
  });
  const watched = ['chat-1'];
  const { container, unmount } = renderWithTrpc(<WatchedChats />, async () =>
    watched.map((chatId) => ({ id: chatId, chatId })),
  );
  await waitFor(() => expect(container.textContent).toBe('chat-1'));

  watched.push('chat-2');
  listeners.get('pr-watch:changed')?.();
  await waitFor(() => expect(container.textContent).toBe('chat-1 chat-2'));

  unmount();
  expect(listeners.size).toBe(0);
});
