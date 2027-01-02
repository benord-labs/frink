// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import superjson from 'superjson';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrowserState } from '../../../../shared/types/browser';
import { TooltipProvider } from '@/components/ui/tooltip';

type Call = { id: number; type: string; path: string; input: unknown };
type Reply = {
  id?: number;
  result: { type: 'data'; data: ReturnType<typeof superjson.serialize> };
};

// Stands in for the main process, before the client that talks to it is loaded.
const main = vi.hoisted(() => {
  const calls: Call[] = [];
  const listeners: Array<(reply: Reply) => void> = [];
  const electronTRPC = {
    sendMessage: ({ operation }: { operation?: Call }) => void (operation && calls.push(operation)),
    onMessage: (listener: (reply: Reply) => void) => void listeners.push(listener),
  };
  Object.assign(globalThis, { electronTRPC });
  return { calls, listeners };
});

const { BrowserPanel } = await import('./index');

// A crashed page shows words instead of the native view, which has no place in a test.
const STATE: BrowserState = {
  chatId: 'c1',
  pages: [
    {
      pageId: 'p1',
      url: 'https://docs.test/',
      title: 'Docs',
      loading: false,
      canGoBack: false,
      canGoForward: false,
      crashed: true,
      errorCount: 0,
      ownerSubChatId: null,
      controller: { kind: 'none' },
      caption: null,
    },
  ],
  activePageId: 'p1',
  emulation: {},
};

function showPanel(state: BrowserState) {
  render(
    <TooltipProvider>
      <BrowserPanel chatId="c1" cwd={null} />
    </TooltipProvider>,
  );
  const feed = main.calls.find((call) => call.path === 'browser.state');
  const reply: Reply = {
    id: feed?.id,
    result: { type: 'data', data: superjson.serialize(state) },
  };
  act(() => main.listeners.forEach((send) => send(reply)));
}

const mutations = () => main.calls.filter((call) => call.type === 'mutation');

describe('BrowserPanel', () => {
  beforeEach(() => void main.calls.splice(0));
  afterEach(cleanup);

  it('asks for the closed page back from its menu once the chat has one', () => {
    showPanel({ ...STATE, canReopen: true });
    const menu = screen.getByRole('button', { name: 'More browser options' });
    fireEvent.keyDown(menu, { key: 'Enter' });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Reopen closed page' }));
    expect(mutations()).toMatchObject([
      { path: 'browser.reopenPage', input: superjson.serialize({ chatId: 'c1' }) },
    ]);
  });
});
