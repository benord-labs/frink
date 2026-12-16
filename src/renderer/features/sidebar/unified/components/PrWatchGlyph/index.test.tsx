// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import { afterEach, describe, expect, it } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { type PrWatch, prWatchesByChatAtom } from '@/lib/agent-chat/pr-watch/store';
import { PrWatchGlyph } from './index';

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
  store.set(prWatchesByChatAtom, new Map(watches.map((item) => [item.chatId, item])));
  return render(
    <Provider store={store}>
      <TooltipProvider>
        <PrWatchGlyph chatId="chat-1" />
      </TooltipProvider>
    </Provider>,
  );
}

afterEach(cleanup);

describe('PrWatchGlyph', () => {
  it('renders nothing for a chat with no watched pull request', () => {
    const { container } = renderGlyph([watch({ chatId: 'other' })]);
    expect(container).toBeEmptyDOMElement();
  });

  it('names the PR and its state, and its menu opens the PR or stops watching', () => {
    renderGlyph([watch()]);

    const button = screen.getByRole('button', { name: 'PR #7 · Ready to merge' });
    fireEvent.keyDown(button, { key: 'Enter' });

    expect(screen.getByRole('menuitem', { name: 'Open PR #7' })).toHaveAttribute(
      'href',
      'https://github.com/o/r/pull/7',
    );
    expect(screen.getByRole('menuitem', { name: 'Stop watching' })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: /Resume|Watch again/ })).toBeNull();
  });
});
