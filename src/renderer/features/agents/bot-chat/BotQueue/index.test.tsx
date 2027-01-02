// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';
import { Provider } from 'jotai';
import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { activeOverlayAtom } from '@/lib/atoms/agent-navigation-atoms';
import { noteBotHomeAtom } from '@/lib/bot/bot-chat';
import { botSendsAtom } from '@/lib/bot/bot-sends';
import { useBotQueue } from '@/lib/bot/use-bot-queue';
import { appStore } from '@/lib/jotai-store';
import { BOT_HOME, BOT_ITEM } from '@/lib/test-utils/bot-home';
import { renderWithTrpc } from '@/lib/test-utils/render-with-trpc';
import { TooltipProvider } from '@/components/ui/tooltip';
import { BotSends } from '../BotSends';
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
  appStore.set(botSendsAtom, { ...appStore.get(botSendsAtom), waiting: [] });
});

function Chat({ chatId }: { chatId: string }): ReactNode {
  return <BotQueue chatId={chatId} jobs={useBotQueue(chatId)} />;
}

const HELD_UNTIL = new Date(2026, 5, 10, 9, 2).getTime();

function renderIn(
  chatId: string,
  beside?: ReactNode,
  asker: { id: string; name: string } | null = null,
) {
  appStore.set(noteBotHomeAtom, {
    ...BOT_HOME,
    items: [
      { ...BOT_ITEM, id: 'now', state: 'running', title: 'Going now' },
      { ...BOT_ITEM, id: 'next', state: 'queued', title: 'List the red phone' },
      { ...BOT_ITEM, id: 'own', state: 'queued', title: 'Look up the weather', app: null },
      { ...BOT_ITEM, id: 'held', state: 'queued', title: 'Answer Sam', beginsAt: HELD_UNTIL },
    ],
  });
  return renderWithTrpc(
    <Provider store={appStore}>
      <TooltipProvider>
        <Chat chatId={chatId} />
        {beside}
      </TooltipProvider>
    </Provider>,
    async ({ path, input }) => {
      asked(path, input);
      return path === 'chats.get' ? asker : null;
    },
  );
}

it('shows what the bot does next, in order, and removes what the person crosses out', async () => {
  const { container } = renderIn('bot-chat');
  expect(screen.getByText(`3 in queue for ${BOT_HOME.profile.name}`)).toBeInTheDocument();
  const name = `Collapse queue for ${BOT_HOME.profile.name}`;
  expect(screen.getByRole('button', { name })).toBeInTheDocument();
  expect(container).not.toHaveTextContent('Going now');
  expect(container).toHaveTextContent(/Stockroom: List the red phone.*Look up the weather/);
  expect(container).toHaveTextContent(/Answer SamReplies at 0?9:02/);
  // It takes them in turn, so there is nothing to edit, send or move
  expect(screen.queryByRole('button', { name: /Edit|Send now|Steer/ })).toBeNull();
  expect(container.querySelector('[aria-disabled="true"]')).toBeNull();
  fireEvent.click(screen.getAllByRole('button', { name: 'Remove from queue' })[0]);
  await vi.waitFor(() => expect(asked).toHaveBeenCalledWith('bot.cancel', { id: 'next' }));
});

it('shows nothing in any other chat', () => {
  expect(renderIn('chat-1').container).toBeEmptyDOMElement();
});

it('keeps the first same-title question on the message box, then shows the next', async () => {
  renderIn('bot-chat');
  const first = {
    ...BOT_ITEM,
    id: 'blue',
    state: 'needs_you' as const,
    ask: 'question' as const,
    question: 'Does the blue shop need it?',
  };
  const second = { ...first, id: 'red', question: 'Does the red shop need it?' };
  act(() => appStore.set(noteBotHomeAtom, { ...BOT_HOME, items: [first, second] }));
  expect(screen.getByRole('region', { name: 'Waiting for you' })).toHaveTextContent(first.question);
  expect(screen.getByText('1 of 2')).toBeVisible();
  expect(screen.queryByText(second.question)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
  await vi.waitFor(() =>
    expect(asked).toHaveBeenCalledWith('bot.decide', { id: first.id, say: 'no' }),
  );
  act(() =>
    appStore.set(noteBotHomeAtom, {
      ...BOT_HOME,
      items: [{ ...first, state: 'cancelled' }, second],
    }),
  );
  expect(screen.getByRole('region', { name: 'Waiting for you' })).toHaveTextContent(
    second.question,
  );
  expect(screen.queryByText('1 of 2')).toBeNull();
  act(() => appStore.set(noteBotHomeAtom, BOT_HOME));
  expect(screen.queryByRole('region', { name: 'Waiting for you' })).toBeNull();
});

it('takes a double click as an answer to the first question only', async () => {
  renderIn('bot-chat');
  const ask = (id: string) => ({
    ...BOT_ITEM,
    id,
    state: 'needs_you' as const,
    ask: 'question' as const,
    question: `May I send the ${id} one?`,
    preview: `To: ${id}`,
  });
  act(() => appStore.set(noteBotHomeAtom, { ...BOT_HOME, items: [ask('blue'), ask('red')] }));
  const yes = () => screen.getByRole('button', { name: 'Yes, send it' });
  fireEvent.click(yes(), { detail: 1 });
  await vi.waitFor(() => expect(asked).toHaveBeenCalledTimes(1));
  act(() => appStore.set(noteBotHomeAtom, { ...BOT_HOME, items: [ask('red')] }));
  fireEvent.click(yes(), { detail: 2 });
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(asked).toHaveBeenCalledTimes(1);
  fireEvent.click(yes(), { detail: 1 });
  await vi.waitFor(() => expect(asked).toHaveBeenCalledTimes(2));
  expect(asked.mock.calls.map(([, input]) => input.id)).toEqual(['blue', 'red']);
});

const LETTER = {
  requestId: 'letter',
  scope: { type: 'folder' as const, folderId: '' },
  path: 'https://mail.example.com',
  operation: 'write' as const,
  chatId: 'helper',
  prompt: {
    tool: 'BrowserSend',
    input: {
      url: 'https://mail.example.com/inbox',
      title: 'Mail',
      button: 'Send',
      fields: [{ name: 'To', value: 'desk@example.com' }],
      messages: [{ name: 'Message Body', value: 'Hello,\n\nCould we do Friday?' }],
    },
    reason: 'no-matching-rule' as const,
    suggestedRules: ['BrowserSend(https://mail.example.com)'],
  },
};

it.each([
  ['Yes, send it', 'approve', ['letter', undefined]],
  [
    'Yes, always',
    'approve',
    [
      'letter',
      { scope: 'user', ruleString: 'BrowserSend(https://mail.example.com)', ruleType: 'allow' },
    ],
  ],
  ['Not now', 'deny', ['letter']],
] as const)('asks to send a message as the bot asks anything: %s', (name, does, given) => {
  const answers = { approve: vi.fn(), deny: vi.fn() };
  renderIn('bot-chat');
  act(() => appStore.set(botSendsAtom, { waiting: [LETTER], ...answers }));
  const card = screen.getByRole('region', { name: 'Message to send' });
  expect(card).toHaveTextContent('May I send this on mail.example.com?');
  expect(card).toHaveTextContent(/desk@example\.com.*Could we do Friday\?/);
  fireEvent.click(screen.getByRole('button', { name }), { detail: 2 });
  expect(answers[does]).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name }), { detail: 1 });
  expect(answers[does].mock.calls).toEqual([given]);
});

it('names the chat that wrote the message when it is another one', async () => {
  renderIn('bot-chat', undefined, { id: 'helper', name: 'Weekly letter' });
  act(() => appStore.set(botSendsAtom, { waiting: [LETTER], approve: vi.fn(), deny: vi.fn() }));
  expect(await screen.findByRole('button', { name: 'Weekly letter' })).toBeVisible();
});

it('shows a message to send in the corner only while the bot’s chat is not on screen', () => {
  const answers = { approve: vi.fn(), deny: vi.fn() };
  appStore.set(botSendsAtom, { waiting: [LETTER], ...answers });
  const shown = (chatId: string) => {
    const { unmount } = renderIn(chatId, <BotSends isLoose />);
    const { length } = screen.getAllByRole('region', { name: 'Message to send' });
    unmount();
    return length;
  };
  expect([shown('chat-1'), shown('bot-chat'), shown('chat-1')]).toEqual([1, 1, 1]);
  // Settings covers the chat, which is still there.
  appStore.set(activeOverlayAtom, 'settings');
  expect(shown('bot-chat')).toBe(2);
  appStore.set(activeOverlayAtom, null);
});

it('says in the corner that the message is the bot’s, and opens its chat', async () => {
  const own = { ...LETTER, chatId: 'bot-chat' };
  appStore.set(botSendsAtom, { waiting: [own], approve: vi.fn(), deny: vi.fn() });
  const { name } = BOT_HOME.profile;
  renderIn('chat-1', <BotSends isLoose />, { id: 'bot-chat', name });
  const card = screen.getByRole('region', { name: 'Message to send' });
  expect(within(card).getAllByText(name)).toHaveLength(1);
  fireEvent.click(within(card).getByRole('button', { name }));
  await vi.waitFor(() =>
    expect(asked).toHaveBeenCalledWith('brief.openTarget', { chatId: 'bot-chat' }),
  );
});

it('shows one card and one app name, however many questions of many apps wait', () => {
  renderIn('bot-chat');
  act(() =>
    appStore.set(noteBotHomeAtom, {
      ...BOT_HOME,
      items: Array.from({ length: 40 }, (_, n) => ({
        ...BOT_ITEM,
        id: `shop-${n}`,
        app: { id: `shop-${n}`, name: `Shop ${n}`, icon: null },
        state: 'needs_you' as const,
        ask: 'question' as const,
        question: `Does shop ${n} need it?`,
      })),
    }),
  );
  const card = screen.getByRole('region', { name: 'Waiting for you' });
  expect(card).toHaveTextContent('1 of 40');
  expect(card).toHaveTextContent('Shop 0');
  expect(card).toHaveTextContent('Does shop 0 need it?');
  expect(card).not.toHaveTextContent('Shop 1');
  expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
});

it('keeps an opened picture on screen when the last ask is gone', () => {
  renderIn('bot-chat');
  const picture = 'frink-attachment://bot/job/job-1/0.png';
  const ask = { ...BOT_ITEM, id: 'photo', state: 'waiting' as const, picture };
  const shown = () => screen.queryAllByRole('img', { name: BOT_ITEM.title });
  act(() => appStore.set(noteBotHomeAtom, { ...BOT_HOME, items: [ask] }));
  fireEvent.click(screen.getByRole('button', { name: 'Open the picture' }));
  expect(shown()).toHaveLength(1);
  act(() => appStore.set(noteBotHomeAtom, BOT_HOME));
  expect(screen.queryByRole('region', { name: 'Waiting for you' })).toBeNull();
  expect(shown()).toHaveLength(1);
});
