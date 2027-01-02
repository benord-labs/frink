// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, waitFor } from '@testing-library/react';
import { observable } from '@trpc/server/observable';
import { Provider } from 'jotai';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { appStore } from '@/lib/jotai-store';
import { trpc } from '@/lib/trpc';
import { selectedAgentChatIdAtom, showNewChatFormAtom } from '../atoms';
import { ChatView } from './active-chat';

// `lib/trpc` wires its ipc client at import time, so the preload bridge must exist first.
vi.hoisted(() => {
  Object.assign(globalThis, {
    electronTRPC: { onMessage: () => () => undefined, sendMessage: () => undefined },
  });
});

/** A real trpc client that knows no chat, and leaves every other question open. */
const createTestClient = () =>
  trpc.createClient({
    links: [
      () =>
        ({ op }) =>
          observable((observer) => {
            if (op.path !== 'chats.get') return;
            observer.next({ result: { data: null } });
            observer.complete();
          }),
    ],
  });

afterEach(cleanup);

describe('ChatView', () => {
  it('offers a new chat when the chosen one no longer exists', async () => {
    appStore.set(selectedAgentChatIdAtom, 'deleted-chat');
    appStore.set(showNewChatFormAtom, false);
    const queryClient = new QueryClient();
    render(
      <trpc.Provider client={createTestClient()} queryClient={queryClient}>
        <QueryClientProvider client={queryClient}>
          <Provider store={appStore}>
            <TooltipProvider>
              <ChatView chatId="deleted-chat" isSidebarOpen onToggleSidebar={() => undefined} />
            </TooltipProvider>
          </Provider>
        </QueryClientProvider>
      </trpc.Provider>,
    );
    await waitFor(() => expect(appStore.get(showNewChatFormAtom)).toBe(true));
    expect(appStore.get(selectedAgentChatIdAtom)).toBeNull();
  }, 60_000);
});
