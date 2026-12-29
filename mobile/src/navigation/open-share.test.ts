import { expect, it } from 'vitest';
import { StackRouter, TabRouter } from '@react-navigation/routers';
import { chatForShares, shareActions } from './open-share';

type Open = { name: string; params?: { id: string } };
const screens = (...routeNames: string[]) => ({
  routeNames,
  routeParamList: {},
  routeGetIdList: {},
});
/** The app with these screens open in the Chats tab, the last one on top. */
function root(...open: Open[]) {
  const chats = {
    ...StackRouter({}).getInitialState(screens('Chats', 'Chat', 'Voice')),
    key: 'chats-stack',
    index: open.length,
    routes: [{ name: 'Chats' }, ...open].map((route, n) => ({ ...route, key: `route-${n}` })),
  };
  const tabs = TabRouter({}).getInitialState(screens('ChatsTab', 'QueueTab'));
  const routes = tabs.routes.map((route) =>
    route.name === 'ChatsTab' ? { ...route, state: chats } : route,
  );
  return {
    ...StackRouter({}).getInitialState(screens('Tabs')),
    routes: [{ key: 'tabs', name: 'Tabs', state: { ...tabs, routes } }],
  };
}
const PIP = { id: 'chat-bot', bot: true } as const;
/** What happens in the Chats tab once it is in front. */
const moves = (...input: Parameters<typeof shareActions>) => shareActions(...input).slice(1);

it('opens the chat on top of what was open', () => {
  expect(moves(root({ name: 'Chat', params: { id: 'chat-1' } }), PIP)).toMatchObject([
    { type: 'PUSH', target: 'chats-stack', payload: { name: 'Chat', params: PIP } },
  ]);
});

it('goes back to the chat when it is open, so its box is there only once', () => {
  const chat = { name: 'Chat', params: { id: 'chat-bot' } };
  expect(moves(root(chat), PIP)).toEqual([]);
  expect(moves(root(chat, { name: 'Voice', params: { id: 'chat-bot' } }), PIP)).toMatchObject([
    { type: 'POP', target: 'chats-stack', payload: { count: 1 } },
  ]);
});

it('does the same for a new chat', () => {
  expect(moves(root({ name: 'Chat' }), undefined)).toEqual([]);
  expect(moves(root(), undefined)).toMatchObject([{ type: 'PUSH', payload: { name: 'Chat' } }]);
});

it('goes to the bot, making its chat the first time, or to a new chat without a bot', async () => {
  const makeChat = async () => ({ chatId: 'made' });
  const bot = (chatId: string | null) => ({ chatId });
  expect(await chatForShares(bot('chat-bot'), makeChat)).toEqual(PIP);
  expect(await chatForShares(bot(null), makeChat)).toEqual({ id: 'made', bot: true });
  expect(await chatForShares(undefined, makeChat)).toBeUndefined();
});
