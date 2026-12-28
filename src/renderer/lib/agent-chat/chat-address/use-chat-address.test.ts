// @vitest-environment happy-dom
import { cleanup, renderHook } from '@testing-library/react';
import { createStore } from 'jotai';
import { afterEach, expect, it, vi } from 'vitest';
import { selectedAgentChatIdAtom } from '../../atoms/agent-navigation-atoms';
import { useChatAddress } from './use-chat-address';

const store = createStore();
const onNewChat = vi.fn();
const address = () => new URLSearchParams(window.location.search).get('chat');

/** Mounts the chat surface; `select` changes the chat while it shows. */
function show() {
  const { rerender, unmount } = renderHook(() =>
    useChatAddress(
      store.get(selectedAgentChatIdAtom),
      (chatId) => store.set(selectedAgentChatIdAtom, chatId),
      onNewChat,
    ),
  );
  const select = (chatId: string | null) => {
    store.set(selectedAgentChatIdAtom, chatId);
    rerender();
  };
  return { select, unmount };
}

afterEach(cleanup);

it('opens the chat the window came with, and never again after another was chosen', () => {
  window.history.replaceState({}, '', '/?chat=first');
  const { select, unmount } = show();
  expect(store.get(selectedAgentChatIdAtom)).toBe('first');
  select('second');
  expect(address()).toBe('second');

  // Another page takes the chat surface away, and a chat is chosen from there.
  unmount();
  store.set(selectedAgentChatIdAtom, 'third');
  const back = show();
  expect(store.get(selectedAgentChatIdAtom)).toBe('third');
  expect(address()).toBe('third');

  expect(onNewChat).not.toHaveBeenCalled();
  back.select(null);
  expect(address()).toBeNull();
  expect(onNewChat).toHaveBeenCalledOnce();
});
