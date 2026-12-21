// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import * as prWatchStore from '@/lib/agent-chat/pr-watch/store';
import { groupByChat, type PrWatch, prWatchesByChatAtom } from '@/lib/agent-chat/pr-watch/store';
import { PrWatchGlyph } from './index';

const openLink = vi.spyOn(prWatchStore, 'openPrWatchLink');

const watch = (overrides: Partial<PrWatch> = {}): PrWatch => ({
  id: 'w1',
  chatId: 'chat-1',
  prUrl: 'https://github.com/o/r/pull/7',
  status: 'watching',
  snapshot: { number: 7, title: 'Add the thing', phase: 'ready', failing: [], ignored: [] },
  ...overrides,
});

function renderGlyph(watches: PrWatch[]) {
  const store = createStore();
  store.set(prWatchesByChatAtom, groupByChat(watches));
  return render(
    <Provider store={store}>
      <TooltipProvider>
        <PrWatchGlyph chatId="chat-1" />
      </TooltipProvider>
    </Provider>,
  );
}

beforeEach(() => {
  openLink.mockReset().mockResolvedValue(undefined);
});
afterEach(cleanup);

describe('PrWatchGlyph', () => {
  it('renders nothing for a chat with no watched pull request', () => {
    const { container } = renderGlyph([watch({ chatId: 'other' })]);
    expect(container).toBeEmptyDOMElement();
  });

  it('names the PR and its state, and opens the PR in the chat’s own browser', () => {
    renderGlyph([watch()]);

    fireEvent.keyDown(screen.getByRole('button', { name: 'PR #7 · Ready to merge' }), {
      key: 'Enter',
    });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Open PR #7' }));

    expect(openLink).toHaveBeenCalledWith('chat-1', 'https://github.com/o/r/pull/7');
  });

  it('gives every PR a chat watches its own controls', () => {
    renderGlyph([
      watch(),
      watch({
        id: 'w2',
        prUrl: 'https://github.com/o/r/pull/8',
        status: 'paused',
        snapshot: { number: 8, title: 'Stacked', phase: 'failing', failing: ['lint'], ignored: [] },
      }),
    ]);

    const button = screen.getByRole('button', { name: /PR #7 · Ready to merge\nPR #8/ });
    fireEvent.keyDown(button, { key: 'Enter' });

    expect(screen.getByRole('menuitem', { name: 'Open PR #7' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: 'Open PR #8' })).toBeInTheDocument();
    expect(screen.getAllByRole('menuitem', { name: 'Stop watching' })).toHaveLength(2);
    expect(screen.getByRole('menuitem', { name: 'Resume watching' })).toBeInTheDocument();
  });
});
