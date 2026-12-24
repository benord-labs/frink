// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { UIMessage } from 'ai';
import { createStore, Provider } from 'jotai';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useSearchScrollManager } from '../main/active-chat/components/MessageSyncManager';
import { chatSearchCurrentMatchAtom, chatSearchOpenAtom } from './chat-search-atoms';
import { ChatSearchBar } from './chat-search-bar';

const container = document.createElement('div');
const containerRef = { current: container };
const jump = vi.fn();

function SearchedChat({ messages }: { messages: UIMessage[] }) {
  useSearchScrollManager(containerRef, jump);
  return <ChatSearchBar messages={messages} />;
}

/** Five messages that match, then the reply being written; `written` is how much of it there is. */
function chat(written: number, removed: string[] = []): UIMessage[] {
  const texts = ['fix a', 'fix b', 'fix c', 'fix d', 'fix e', 'more '.repeat(written)];
  return texts
    .map((text, i): UIMessage => ({
      id: `m${i}`,
      role: 'assistant',
      parts: [{ type: 'text', text }],
    }))
    .filter((message) => !removed.includes(message.id));
}

function openSearch() {
  const store = createStore();
  store.set(chatSearchOpenAtom, true);
  const ui = (messages: UIMessage[]) => (
    <Provider store={store}>
      <SearchedChat messages={messages} />
    </Provider>
  );
  const { rerender } = render(ui(chat(0)));
  const input = screen.getByRole('searchbox', { name: 'Search chat' });
  return {
    store,
    update: (messages: UIMessage[]) => rerender(ui(messages)),
    type: (value: string) => fireEvent.change(input, { target: { value } }),
    next: () => fireEvent.keyDown(input, { key: 'Enter' }),
  };
}

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  vi.useFakeTimers();
  const highlight = document.createElement('span');
  highlight.className = 'search-highlight-current';
  highlight.scrollIntoView = () => undefined;
  container.replaceChildren(highlight);
});

afterEach(() => {
  cleanup();
  jump.mockClear();
  vi.useRealTimers();
});

it('finds matches while the agent keeps writing, including the ones it adds', async () => {
  const search = openSearch();
  search.type('fix');
  for (let written = 1; written <= 10; written++) {
    search.update(chat(written));
    await wait(50);
  }
  expect(screen.getByText('1 of 5')).toBeTruthy();

  for (let written = 1; written <= 10; written++) {
    const reply: UIMessage = {
      id: 'm6',
      role: 'assistant',
      parts: [{ type: 'text', text: `fix f ${'more '.repeat(written)}` }],
    };
    search.update([...chat(10), reply]);
    await wait(50);
  }
  expect(screen.getByText('1 of 6')).toBeTruthy();
});

it('stays on the match you stepped to, without scrolling, when new output arrives', async () => {
  const search = openSearch();
  search.type('fix');
  await wait(500);
  search.next();
  search.next();
  search.next();
  await wait(500);
  expect(jump).toHaveBeenCalled();
  jump.mockClear();

  // An earlier match goes at the same time, so the one being read moves up a place.
  search.update(chat(1, ['m0']));
  await wait(500);
  // The refresh renders when the first wait ends; a scroll would start only after that.
  await wait(500);

  expect(screen.getByText('3 of 4')).toBeTruthy();
  expect(search.store.get(chatSearchCurrentMatchAtom)?.messageId).toBe('m3');
  expect(jump).not.toHaveBeenCalled();
});

it('starts again from the first match when the text you typed changes', async () => {
  const search = openSearch();
  search.type('fi');
  await wait(500);
  search.next();
  search.type('fix');
  await wait(500);
  expect(screen.getByText('1 of 5')).toBeTruthy();
});
