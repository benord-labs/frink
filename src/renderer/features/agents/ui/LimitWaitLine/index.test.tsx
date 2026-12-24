// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import type { Operation } from '@trpc/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LimitWait } from '../../../../../shared/types/limit-wait';
import { TooltipProvider } from '../../../../components/ui/tooltip';
import { renderWithTrpc } from '../../../../lib/test-utils/render-with-trpc';
import { LimitWaitLine } from '.';

// `lib/trpc` wires its ipc client at import time, so the preload bridge must exist first.
vi.hoisted(() => {
  Object.assign(globalThis, {
    electronTRPC: { onMessage: () => () => undefined, sendMessage: () => undefined },
  });
});

afterEach(cleanup);

const HOUR = 60 * 60_000;

const LOGIN = { id: 'login-1', isBlocked: false };

function renderLine(wait: Partial<LimitWait>, account: typeof LOGIN | null = LOGIN) {
  const calls: Array<{ path: string; input: unknown }> = [];
  const answer = async (op: Operation) => {
    calls.push({ path: op.path, input: op.input });
    if (op.path === 'chats.get') return { provider: 'claude-code' };
    if (op.path === 'claudeCode.listAccounts') return [];
    return op.path === 'claudeCode.getResolvedAccount' ? account : null;
  };
  const full = (changed: Partial<LimitWait>): LimitWait => ({
    chatId: 'chat-1',
    subChatId: 'tab-1',
    provider: 'claude-code',
    state: 'waiting',
    kind: 'continue',
    restart: null,
    resetsAt: Date.now() + HOUR,
    resumeAt: Date.now() + HOUR + 60_000,
    keepsAwake: true,
    ...changed,
  });
  const line = (changed: Partial<LimitWait>) => (
    <TooltipProvider>
      <LimitWaitLine chatId="chat-1" wait={full(changed)} />
    </TooltipProvider>
  );
  const { rerender } = renderWithTrpc(line(wait), answer);
  const sent = (path: string) =>
    calls.filter((call) => call.path === path).map((call) => call.input);
  return { sent, rerender: (changed: Partial<LimitWait>) => rerender(line(changed)) };
}

const MOVED = { state: 'moved', kind: 'retry', resumeAt: null, keepsAwake: false } as const;

describe('LimitWaitLine', () => {
  it('says when a waiting chat carries on, and lets the person cancel or carry on now', async () => {
    const { sent } = renderLine({});
    expect(screen.getByRole('status')).toHaveTextContent(
      /Claude usage limit reached\. Carries on by itself/,
    );
    expect(screen.getByText(/keeps your (Mac|computer) awake until then/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: "Don't carry on by itself" }));
    fireEvent.click(screen.getByRole('button', { name: 'Continue from where the chat stopped' }));
    await waitFor(() => expect(sent('limitWaits.carryOnNow')).toEqual([{ subChatId: 'tab-1' }]));
    expect(sent('limitWaits.setArmed')).toEqual([{ subChatId: 'tab-1', armed: false }]);
    expect(screen.getByText('Carry on now')).toBeInTheDocument();
  });

  it('offers to carry on at reset once turned off, and never calls a Retry "Carry on now"', async () => {
    const { sent } = renderLine({ state: 'off', kind: 'retry', resumeAt: null });
    expect(screen.getByRole('status')).toHaveTextContent(/It resets/);
    fireEvent.click(screen.getByRole('button', { name: 'Carry on by itself at reset' }));
    await waitFor(() =>
      expect(sent('limitWaits.setArmed')).toEqual([{ subChatId: 'tab-1', armed: true }]),
    );
    expect(screen.getByText('Retry')).toBeInTheDocument();
    expect(screen.queryByText('Carry on now')).not.toBeInTheDocument();
  });

  it('offers a chat cut off by Frink closing no other login and no reset to wait for', async () => {
    const restart = { midTurn: true, asking: false, background: [] };
    const { rerender } = renderLine({ restart, resetsAt: null, resumeAt: Date.now() + 55_000 });
    expect(screen.getByRole('status')).toHaveTextContent(/Frink closed while this was working/);
    expect(screen.getByText("Don't carry on")).toBeInTheDocument();
    rerender({ restart, state: 'off', resetsAt: null, resumeAt: null });
    expect(await screen.findByText('Continue')).toBeInTheDocument();
    for (const name of ['Add account…', 'Carry on by itself at reset']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
  });

  it('shows a chat moved to another login as its recovery alone', async () => {
    renderLine(MOVED);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    await screen.findByRole('button', { name: 'Add account…' });
    expect(screen.getByRole('button', { name: 'Send your message again' })).toBeInTheDocument();
    for (const name of ["Don't carry on by itself", 'Carry on by itself at reset']) {
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    }
  });

  it('keeps the row mounted when its wait moves to another login', async () => {
    const { rerender } = renderLine({});
    // The other-login buttons hold a pending "Retry with" across that very move.
    const button = await screen.findByRole('button', { name: 'Add account…' });
    rerender(MOVED);
    expect(screen.getByRole('button', { name: 'Add account…' })).toBe(button);
  });

  it('offers no recovery of its own for a chat whose login was removed', async () => {
    renderLine(MOVED, null);
    await screen.findByRole('button', { name: 'Sign in to Claude…' });
    expect(
      screen.queryByRole('button', { name: 'Send your message again' }),
    ).not.toBeInTheDocument();
  });
});
