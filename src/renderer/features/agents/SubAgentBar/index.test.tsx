// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { getDefaultStore } from 'jotai';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { isSubAgentChat } from '@/lib/agent-chat/sub-agents/sub-agent-chats';
import { selectedAgentChatIdAtom } from '@/lib/atoms/agent-navigation-atoms';
import { botChatAtom } from '@/lib/bot/bot-chat';
import { renderWithTrpc } from '@/lib/test-utils/render-with-trpc';
import { BOT_PROFILE } from '../../../../shared/types/bot';
import type { SubAgentParentView } from '../../../../shared/types/sub-agents';
import { SubAgentBar } from '.';

// `lib/trpc` wires its ipc client at import time, so the preload bridge must exist first.
const main = await vi.hoisted(async () => {
  const { installFakeMain } = await import('@/lib/test-utils/fake-main');
  return installFakeMain();
});

const store = getDefaultStore();
beforeEach(() => {
  store.set(selectedAgentChatIdAtom, 'child');
  store.set(botChatAtom, null);
});
afterEach(cleanup);

const renderBar = (parent: SubAgentParentView | null, chatId = 'child') =>
  renderWithTrpc(<SubAgentBar chatId={chatId} />, async () => parent);

it('names the chat a sub-agent works for, and goes back to it', async () => {
  renderBar({ parentChatId: 'parent', parentName: 'Stockroom photos', isBot: false });
  expect(await screen.findByText('Sub-agent of Stockroom photos')).toBeInTheDocument();
  expect(isSubAgentChat('child')).toBe(true);

  fireEvent.click(screen.getByRole('button', { name: 'Back to Stockroom photos' }));
  expect(store.get(selectedAgentChatIdAtom)).toBe('parent');
});

it('calls the bot by its name, and goes back to its own chat', async () => {
  const profile = { ...BOT_PROFILE, name: 'Dot' };
  store.set(botChatAtom, { chatId: 'bot', profile });
  main.answer = async () => ({ chatId: 'bot', subChatId: 'bot-1', profile, items: [] });
  renderBar({ parentChatId: 'bot', parentName: 'Untitled chat', isBot: true });

  fireEvent.click(await screen.findByRole('button', { name: 'Back to Dot' }));
  expect(screen.getByText('Sub-agent of Dot')).toBeInTheDocument();
  await waitFor(() => expect(store.get(selectedAgentChatIdAtom)).toBe('bot'));
});

it('shows nothing above any other chat', async () => {
  const { container } = renderBar(null, 'ordinary');
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(container).toBeEmptyDOMElement();
  expect(isSubAgentChat('ordinary')).toBe(false);
});
