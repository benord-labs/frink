// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { observable } from '@trpc/server/observable';
import { expect, it, vi } from 'vitest';
import type { SmallCalls } from '../../../../../shared/types/usage-history';
import { trpc } from '../../../../lib/trpc';
import { AgentsUsageTab } from '.';

// `lib/trpc` wires its ipc client at import time, so the preload bridge must exist first.
vi.hoisted(() => {
  Object.assign(globalThis, {
    electronTRPC: { onMessage: () => () => undefined, sendMessage: () => undefined },
  });
});

/** The tab over a real trpc client that answers for the small calls; the rest keeps loading. */
function renderTab(data: SmallCalls) {
  const client = trpc.createClient({
    links: [
      () =>
        ({ op }) =>
          observable((observer) => {
            if (op.path !== 'usageHistory.smallCalls') return;
            observer.next({ result: { data } });
            observer.complete();
          }),
    ],
  });
  const queryClient = new QueryClient();
  render(
    <trpc.Provider client={client} queryClient={queryClient}>
      <QueryClientProvider client={queryClient}>
        <AgentsUsageTab />
      </QueryClientProvider>
    </trpc.Provider>,
  );
}

const rowOf = (label: string) => screen.getByText(label).parentElement?.textContent;

it('shows what the small questions were for and what they came to', async () => {
  renderTab({
    uses: [
      { use: 'bot', calls: 1_200, usd: 3.456 },
      { use: 'names', calls: 1, usd: 0.004 },
    ],
    calls: 1_201,
    usd: 3.46,
    todayUsd: 0,
  });
  await screen.findByText('Small questions to Claude');

  expect(rowOf('Reading your answers to your bot')).toContain('1,200 times · $3.46');
  // Less than a cent is not nothing.
  expect(rowOf('Naming chats and projects')).toContain('1 time · under $0.01');
  expect(rowOf('Today')).toContain('$0.00');
  expect(rowOf('All 30 days')).toContain('1,201 times · $3.46');
});
