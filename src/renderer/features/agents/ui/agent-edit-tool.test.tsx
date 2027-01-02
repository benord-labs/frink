// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { observable } from '@trpc/server/observable';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { trpc } from '@/lib/trpc';
import type { MessagePart } from '../stores/message-store';
import { AgentEditTool } from './agent-edit-tool';

// `lib/trpc` wires its ipc client at import time, so the preload bridge must exist first.
vi.hoisted(() => {
  Object.assign(globalThis, {
    electronTRPC: { onMessage: () => () => undefined, sendMessage: () => undefined },
  });
});

function draw(part: Omit<MessagePart, 'type'>) {
  const queryClient = new QueryClient();
  // A client whose calls never answer: the card shows the file without the worktree setting.
  const client = trpc.createClient({ links: [() => () => observable(() => undefined)] });
  render(
    <trpc.Provider client={client} queryClient={queryClient}>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <AgentEditTool
            part={{ type: 'tool-Edit', toolCallId: 'call', ...part }}
            chatStatus="ready"
          />
        </TooltipProvider>
      </QueryClientProvider>
    </trpc.Provider>,
  );
}

afterEach(cleanup);

describe('AgentEditTool', () => {
  it('shows each file of a Codex patch with its change', () => {
    draw({
      state: 'output-available',
      input: {
        changes: [
          { path: '/p/a.ts', kind: { type: 'update' }, diff: '@@ -1 +1 @@\n-old\n+new\n' },
          { path: '/p/b.ts', kind: { type: 'add' }, diff: 'first\nsecond\n' },
        ],
      },
      output: { changes: [] },
    });
    for (const text of ['a.ts', 'old', 'new', 'b.ts', 'first', 'second']) {
      expect(screen.getByText(text)).toBeInTheDocument();
    }
    expect(screen.getByText('-1')).toBeInTheDocument();
    expect(screen.getByText('+2')).toBeInTheDocument();
  });

  it('says that an edit failed', () => {
    draw({ state: 'output-error', input: { file_path: '/p/a.ts' }, errorText: 'File not found' });
    expect(screen.getByText('a.ts')).toBeInTheDocument();
    expect(screen.getByText('Failed')).toBeInTheDocument();
  });
});
