// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, screen } from '@testing-library/react';
import { Provider } from 'jotai';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { noteBotHomeAtom } from '@/lib/bot/bot-chat';
import { useBotQueue } from '@/lib/bot/use-bot-queue';
import { appStore } from '@/lib/jotai-store';
import { BOT_HOME, BOT_ITEM } from '@/lib/test-utils/bot-home';
import { renderWithTrpc } from '@/lib/test-utils/render-with-trpc';
import { TooltipProvider } from '@/components/ui/tooltip';
import { BotQueue } from '.';

const main = await vi.hoisted(async () => {
  const { installFakeMain } = await import('../../../../lib/test-utils/fake-main');
  return installFakeMain();
});
main.answer = async () => null;

const asked = vi.fn();
afterEach(() => {
  cleanup();
  asked.mockClear();
});

function Chat({ chatId }: { chatId: string }): ReactNode {
  return <BotQueue chatId={chatId} jobs={useBotQueue(chatId)} />;
}

function renderIn(chatId: string) {
  appStore.set(noteBotHomeAtom, {
    ...BOT_HOME,
    items: [
      { ...BOT_ITEM, id: 'now', state: 'running', title: 'Going now' },
      { ...BOT_ITEM, id: 'next', state: 'queued', title: 'List the red phone' },
      { ...BOT_ITEM, id: 'own', state: 'queued', title: 'Look up the weather', app: null },
    ],
  });
  return renderWithTrpc(
    <Provider store={appStore}>
      <TooltipProvider>
        <Chat chatId={chatId} />
      </TooltipProvider>
    </Provider>,
    async ({ path, input }) => {
      asked(path, input);
      return null;
    },
  );
}

it('shows what the bot does next, in order, and removes what the person crosses out', async () => {
  const { container } = renderIn('bot-chat');
  expect(screen.getByText(`2 in queue for ${BOT_HOME.profile.name}`)).toBeInTheDocument();
  const name = `Collapse queue for ${BOT_HOME.profile.name}`;
  expect(screen.getByRole('button', { name })).toBeInTheDocument();
  expect(container).not.toHaveTextContent('Going now');
  expect(container).toHaveTextContent(/Stockroom: List the red phone.*Look up the weather/);
  // It takes them in turn, so there is nothing to edit, send or move
  expect(screen.queryByRole('button', { name: /Edit|Send now|Steer/ })).toBeNull();
  expect(container.querySelector('[aria-disabled="true"]')).toBeNull();
  fireEvent.click(screen.getAllByRole('button', { name: 'Remove from queue' })[0]);
  await vi.waitFor(() => expect(asked).toHaveBeenCalledWith('bot.cancel', { id: 'next' }));
});

it('shows nothing in any other chat', () => {
  expect(renderIn('chat-1').container).toBeEmptyDOMElement();
});
