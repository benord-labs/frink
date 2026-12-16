// @vitest-environment happy-dom
import { cleanup, screen } from '@testing-library/react';
import type { Operation } from '@trpc/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderWithTrpc } from '@/lib/test-utils/render-with-trpc';
import { CommandOutput } from '.';

// `lib/trpc` wires its ipc client at import time, so the preload bridge must exist first.
vi.hoisted(() => {
  Object.assign(globalThis, {
    electronTRPC: { onMessage: () => () => undefined, sendMessage: () => undefined },
  });
});

type Output = { runningForMs: number | null; text: string | null };
let output: Output = { runningForMs: null, text: null };

async function answer(op: Operation): Promise<Output> {
  if (op.path !== 'socket.getCommandOutput')
    throw new Error(`Unexpected test operation: ${op.path}`);
  return output;
}

type Report = (entries: { isIntersecting: boolean }[]) => void;

/** happy-dom never reports an element as visible; output is only pulled while it is. */
class VisibleObserver {
  private readonly report: Report;
  constructor(report: Report) {
    this.report = report;
  }
  observe(): void {
    this.report([{ isIntersecting: true }]);
  }
  disconnect(): void {}
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('CommandOutput', () => {
  it('shows a running command’s latest output and how long it has run', async () => {
    vi.stubGlobal('IntersectionObserver', VisibleObserver);
    output = { runningForMs: 65_000, text: 'PASS src/auth.test.ts' };
    renderWithTrpc(<CommandOutput subChatId="sub-1" commandId="b1" />, answer);

    expect(await screen.findByText('PASS src/auth.test.ts')).toBeTruthy();
    expect(screen.getByText(/^Running for /)).toBeTruthy();
  });

  it('says plainly when Frink can’t read the output', async () => {
    vi.stubGlobal('IntersectionObserver', VisibleObserver);
    output = { runningForMs: 1_000, text: null };
    renderWithTrpc(<CommandOutput subChatId="sub-1" commandId="b1" />, answer);

    expect(await screen.findByText('Frink can’t read this command’s output.')).toBeTruthy();
  });
});
