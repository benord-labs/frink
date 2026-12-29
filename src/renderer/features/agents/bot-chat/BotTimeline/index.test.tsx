// @vitest-environment happy-dom
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { Provider } from 'jotai';
import { toast } from 'sonner';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { activeOverlayAtom } from '@/lib/atoms/agent-navigation-atoms';
import { botPageAtom, botShownItemAtom, noteBotHomeAtom } from '@/lib/bot/bot-chat';
import { appStore } from '@/lib/jotai-store';
import { BOT_HOME, BOT_ITEM } from '@/lib/test-utils/bot-home';
import { renderWithTrpc } from '@/lib/test-utils/render-with-trpc';
import type { BotItem } from '../../../../../shared/types/bot';
import { syncMessagesWithStatusAtom } from '../../stores/message-store';
import { BotTimeline, BotTurnDay, BotTurnWork } from '.';
import { BotQueue } from '../BotQueue';

const main = await vi.hoisted(async () => {
  const { installFakeMain } = await import('../../../../lib/test-utils/fake-main');
  return installFakeMain();
});
main.answer = async () => null;

const ALWAYS = { sites: ['https://shop.example'], why: 'List what you add' };
const NINE = new Date(2030, 0, 2, 9).getTime();
const HOUR = 3_600_000;
const asked = vi.fn();
const JOB_CHAT = { id: 'job-sub', chat: { id: 'job-chat' } };
const readSubChat = vi.fn(async () => JOB_CHAT);

function renderChat(items: Partial<BotItem>[], chatId = 'bot-chat', hasOlder = false) {
  appStore.set(noteBotHomeAtom, {
    ...BOT_HOME,
    items: items.map((item) => ({ ...BOT_ITEM, ...item })),
  });
  const turn = (id: string, text: string) => (
    <div>
      <BotTurnDay userMsgId={id} />
      <p>{text}</p>
      <BotTurnWork userMsgId={id} />
    </div>
  );
  return renderWithTrpc(
    <Provider store={appStore}>
      <BotTimeline chatId={chatId} subChatId="bot-sub" hasOlder={hasOlder}>
        {turn('u1', 'First message')}
        {turn('u2', 'Second message')}
        <BotQueue chatId={chatId} jobs={[]} />
      </BotTimeline>
    </Provider>,
    async ({ path, input }) => {
      if (path === 'chats.getSubChat') return readSubChat();
      asked(path, input);
      return null;
    },
  );
}

/** Two messages, answered an hour apart. */
function answerTwice() {
  const turn = (id: string, startedAt: number) => [
    { id: `u${id}`, role: 'user' as const, parts: [] },
    { id: `a${id}`, role: 'assistant' as const, parts: [], metadata: { startedAt } },
  ];
  appStore.set(syncMessagesWithStatusAtom, {
    messages: [...turn('1', NINE), ...turn('2', NINE + 2 * HOUR)],
    status: 'ready',
    subChatId: 'bot-sub',
  });
}

const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  asked.mockClear();
  readSubChat.mockClear();
  appStore.set(activeOverlayAtom, null);
  appStore.set(botPageAtom, null);
  appStore.set(botShownItemAtom, null);
  appStore.set(syncMessagesWithStatusAtom, { messages: [], status: 'ready', subChatId: 'bot-sub' });
});
afterEach(cleanup);

it('puts background work between the messages it came between, under one line for the day', () => {
  answerTwice();
  const { container } = renderChat([
    { id: 'a', at: NINE + HOUR, state: 'done', summary: 'Between them' },
    { id: 'b', at: NINE + 3 * HOUR, state: 'done', summary: 'After both' },
  ]);
  const text = container.textContent ?? '';
  const order = ['First message', 'Between them', 'Second message', 'After both'];
  expect(
    order.map((part) => text.indexOf(part)).every((at, i, all) => i === 0 || at > all[i - 1]),
  ).toBe(true);
  expect(text.match(/January/g)).toHaveLength(1);
});

it.each([
  ['Yes', { id: 'job-1', say: 'yes' }],
  ['Yes, always', { id: 'job-1', say: 'always', shown: ALWAYS }],
  ['Not now', { id: 'job-1', say: 'no' }],
])('passes on %s to an app that asks', async (label, decision) => {
  renderChat([{ always: ALWAYS }]);
  press(label);
  await vi.waitFor(() => expect(asked).toHaveBeenCalledWith('bot.decide', decision));
});

it('leaves what it has not started to the queue, unless it is asked for from the pane', () => {
  renderChat([
    { id: 'a', state: 'running', title: 'Going now', app: null },
    { id: 'b', state: 'queued', title: 'After that' },
  ]);
  expect(screen.getAllByRole('button', { name: 'Stop' })).toHaveLength(1);
  expect(screen.queryByText('Up next')).toBeNull();
  act(() => appStore.set(botShownItemAtom, 'b'));
  expect(screen.getByText('Up next')).toBeInTheDocument();
});

it('opens the page to sign in on, then lets the job carry on', async () => {
  renderChat([
    {
      state: 'needs_you',
      ask: 'sign_in',
      question: 'Shop wants you to sign in.',
      subChatId: 'job-sub',
    },
  ]);
  press('Sign in');
  await vi.waitFor(() =>
    expect(appStore.get(botPageAtom)).toEqual({ chatId: 'job-chat', itemId: 'job-1' }),
  );
  press('I’m done');
  await vi.waitFor(() =>
    expect(asked).toHaveBeenCalledWith('bot.answer', { id: 'job-1', text: 'I’m done' }),
  );
});

it.each([
  ['answer', async () => JOB_CHAT],
  ['failure', () => Promise.reject(new Error('gone'))],
])('opens and says nothing when a late %s comes while Settings is open', async (_what, late) => {
  const said = vi.spyOn(toast, 'error');
  let settle = (): void => undefined;
  readSubChat.mockImplementationOnce(() => new Promise<void>((go) => (settle = go)).then(late));
  renderChat([{ state: 'needs_you', ask: 'sign_in', question: 'Sign in?', subChatId: 'job-sub' }]);
  press('Sign in');
  await vi.waitFor(() => expect(readSubChat).toHaveBeenCalled());
  appStore.set(activeOverlayAtom, 'settings');
  settle();
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(appStore.get(botPageAtom)).toBeNull();
  expect(said).not.toHaveBeenCalled();
});

it('always shows what waits for the person, and what they ask to see, before older messages load', () => {
  answerTwice();
  const { container } = renderChat(
    [
      { id: 'waits', at: NINE - HOUR, title: 'Waiting since eight' },
      { id: 'over', at: NINE - HOUR, title: 'Over at eight', state: 'done', summary: 'Sorted.' },
    ],
    'bot-chat',
    true,
  );
  expect(screen.getByText('Waiting since eight. Shall I?')).toBeVisible();
  expect(container.querySelector('[data-bot-item="over"]')).toBeNull();
  act(() => appStore.set(botShownItemAtom, 'over'));
  expect(container.querySelector('[data-bot-item="over"]')).not.toBeNull();
});

it('says hello, with something to do right away, while nothing is connected or said', () => {
  renderChat([]);
  expect(screen.getByRole('heading', { name: 'Hi, I’m Pip.' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Find me a cheap flight' })).toBeEnabled();
});

it('leaves every other chat as it is', () => {
  renderChat([{ title: 'Its own work' }], 'another-chat');
  expect(screen.getByText('First message')).toBeVisible();
  expect(screen.queryByText(/Its own work/)).not.toBeInTheDocument();
  expect(screen.queryByRole('heading')).not.toBeInTheDocument();
});

it('pins one full question and identifies the next by its text, even with the same title', () => {
  const questions = ['Does the blue shop need it?', 'Does the red shop need it?'];
  renderChat(
    questions.map((question, n) => ({
      id: `shop-${n}`,
      title: 'Check the shop',
      question,
      state: 'needs_you',
      ask: 'question',
    })),
  );
  expect(screen.getAllByText(questions[0])).toHaveLength(1);
  expect(screen.getByText(`Next: ${questions[1]}`)).toBeVisible();
  expect(screen.getByRole('region', { name: 'Waiting for you' })).toHaveTextContent(questions[0]);
  expect(document.querySelector('[data-bot-item="shop-0"]')).toBeNull();
});
