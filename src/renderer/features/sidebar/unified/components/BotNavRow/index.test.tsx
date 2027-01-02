// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { botChatAtom, noteBotHomeAtom } from '@/lib/bot/bot-chat';
import { BOT_HOME } from '@/lib/test-utils/bot-home';
import { renderWithTrpc } from '@/lib/test-utils/render-with-trpc';
import type { BotSummary } from '../../../../../../shared/types/bot';
import { BotNavRow } from '.';

const main = await vi.hoisted(async () => {
  const { installFakeMain } = await import('../../../../../lib/test-utils/fake-main');
  return installFakeMain();
});
main.answer = async () => BOT_HOME;

const onOpenChat = vi.fn();

function renderRow(summary: Partial<BotSummary> = {}, openChatId: string | null = null) {
  const store = createStore();
  store.set(botChatAtom, null);
  const row = (chatId: string | null) => (
    <Provider store={store}>
      <BotNavRow openChatId={chatId} onOpenChat={onOpenChat} />
    </Provider>
  );
  const { rerender } = renderWithTrpc(row(openChatId), async () => ({ ...BOT_HOME, ...summary }));
  return { store, goTo: (chatId: string) => rerender(row(chatId)) };
}

beforeEach(() => onOpenChat.mockClear());
afterEach(cleanup);

it("opens the bot's chat, then marks itself as the open one", async () => {
  const { goTo } = renderRow();
  const row = screen.getByRole('button', { name: 'Pip' });
  expect(row).not.toHaveAttribute('aria-current');
  fireEvent.click(row);
  await vi.waitFor(() => expect(onOpenChat).toHaveBeenCalledExactlyOnceWith('bot-chat'));
  goTo('bot-chat');
  expect(row).toHaveAttribute('aria-current', 'page');
});

it('says when it needs the person, and else when there is something new', async () => {
  renderRow({ status: 'needs_you', needsYou: true, unread: true });
  expect(await screen.findByRole('button', { name: 'Pip, needs you' })).toBeVisible();
  cleanup();
  renderRow({ unread: true });
  expect(await screen.findByRole('button', { name: 'Pip, something new' })).toBeVisible();
});

it('wears the face its open chat shows', async () => {
  const { store } = renderRow({ status: 'idle' }, 'bot-chat');
  act(() => store.set(noteBotHomeAtom, { ...BOT_HOME, status: 'needs_you', needsYou: true }));
  expect(screen.getByRole('button', { name: 'Pip, needs you' })).toBeVisible();
});

it('goes by the name it was given', async () => {
  renderRow({ profile: { ...BOT_HOME.profile, name: 'Olive' } });
  expect(await screen.findByRole('button', { name: 'Olive' })).toBeVisible();
});
