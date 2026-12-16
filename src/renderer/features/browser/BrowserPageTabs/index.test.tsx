// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BrowserPageState } from '../../../../shared/types/browser';
import { TooltipProvider } from '@/components/ui/tooltip';
import type { BrowserActions } from '@/lib/browser/browser-actions';
import { BrowserPageTabs } from '.';

// `lib/trpc` wires its ipc client at import time, so the preload bridge must exist first.
vi.hoisted(() => {
  Object.assign(globalThis, {
    electronTRPC: { onMessage: () => () => undefined, sendMessage: () => undefined },
  });
});

function page(pageId: string, title: string): BrowserPageState {
  return {
    pageId,
    url: `http://localhost:3000/${pageId}`,
    title,
    loading: false,
    canGoBack: false,
    canGoForward: false,
    crashed: false,
    errorCount: 0,
    ownerSubChatId: null,
    controller: { kind: 'none' },
    caption: null,
  };
}

/** The tabs only call selectPage, closePage and openPage, so the stand-in holds just those. */
function tabActions(members: Pick<BrowserActions, 'selectPage' | 'closePage' | 'openPage'>) {
  // SAFETY: the tabs read no other member of BrowserActions.
  return members as BrowserActions;
}

afterEach(cleanup);

describe('BrowserPageTabs', () => {
  it('moves between pages with the arrow keys and closes the focused one with Delete', () => {
    const selectPage = vi.fn<BrowserActions['selectPage']>();
    const closePage = vi.fn<BrowserActions['closePage']>();
    const actions = tabActions({ selectPage, closePage, openPage: vi.fn() });
    const pages = [page('a', 'Home'), page('b', 'Docs'), page('c', 'Admin')];
    render(
      <TooltipProvider>
        <BrowserPageTabs pages={pages} activePageId="a" actions={actions} />
      </TooltipProvider>,
    );
    const home = screen.getByRole('tab', { name: 'Home' });
    fireEvent.keyDown(home, { key: 'ArrowLeft' });
    expect(selectPage).toHaveBeenLastCalledWith('c');
    expect(screen.getByRole('tab', { name: 'Admin' })).toHaveFocus();
    fireEvent.keyDown(home, { key: 'ArrowRight' });
    expect(selectPage).toHaveBeenLastCalledWith('b');

    fireEvent.keyDown(home, { key: 'Delete' });
    expect(closePage).toHaveBeenCalledWith('a');
  });
});
