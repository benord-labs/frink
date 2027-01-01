// @vitest-environment happy-dom
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import { afterEach, expect, it, vi } from 'vitest';
import { selectedAgentChatIdAtom } from '../../atoms/agent-navigation-atoms';
import { renderWithTrpc } from '../../test-utils/render-with-trpc';
import { useUnseenAskingChat } from './use-unseen-asking-chat';

await vi.hoisted(async () => {
  const { installFakeMain } = await import('../../test-utils/fake-main');
  installFakeMain();
});

function Asking({ chatId }: { chatId?: string }) {
  const chat = useUnseenAskingChat(chatId);
  return chat ? <button onClick={chat.onOpen}>{chat.name}</button> : <p>on screen</p>;
}

function show(openChatId: string, chatId?: string) {
  const store = createStore();
  store.set(selectedAgentChatIdAtom, openChatId);
  const read = vi.fn(async () => ({ id: 'shop', name: 'Lamp shop photos' }));
  renderWithTrpc(
    <Provider store={store}>
      <Asking chatId={chatId} />
    </Provider>,
    read,
  );
  return { store, read };
}

afterEach(cleanup);

it('names a chat that asks from out of sight, and opens it', async () => {
  const { store } = show('other', 'shop');
  fireEvent.click(await screen.findByRole('button', { name: 'Lamp shop photos' }));
  expect(store.get(selectedAgentChatIdAtom)).toBe('shop');
  expect(screen.getByText('on screen')).toBeTruthy();
});

it('says nothing of a chat that is on screen, or of a question no chat asks', () => {
  for (const chatId of ['shop', undefined]) {
    const { read } = show('shop', chatId);
    expect(screen.getByText('on screen')).toBeTruthy();
    expect(read).not.toHaveBeenCalled();
    cleanup();
  }
});
