import { expect, it } from 'vitest';
import { createTalkChats } from './chats';
import { fakeChats, forkOf, LOGIN, PAYMENTS } from './test-utils';

function setup() {
  const { world, sources } = fakeChats();
  const chats = createTalkChats(sources);
  world.needs = [];
  const list = async () => {
    await chats.refresh();
    return (await chats.text(true))?.split('\n') ?? [];
  };
  return { world, sources, chats, list };
}

it('tells a chat and its fork apart in the list, whichever was used last', async () => {
  const { world, list } = setup();
  world.tabs = [forkOf(LOGIN), LOGIN, PAYMENTS];
  expect(await list()).toEqual([
    '1. Login page, the one started second (project website): idle',
    '2. Login page, the one started first (project website): idle',
    '3. Payments API (project shop): idle',
    'Projects: shop, website',
  ]);
});

it('tells a chat apart as soon as it is forked, before the list is read again', async () => {
  const { world, chats, list } = setup();
  world.tabs = [LOGIN];
  await list();
  world.tabs = [LOGIN, forkOf(LOGIN)];
  const first = 'Login page, the one started first';
  expect([chats.get(1)?.name, chats.ofTab(LOGIN.id)?.name]).toEqual([first, first]);
  expect(chats.find('login')).toContain(`1. ${first} (project website)`);
});

it('has words for any number of chats with one name', async () => {
  const { world, chats } = setup();
  const tabs = Array.from({ length: 21 }, (_, at) => ({
    ...LOGIN,
    id: `t${at}`,
    chatId: `c${at}`,
    createdAt: new Date(at * 1_000),
  }));
  world.tabs = tabs;
  const names = tabs.map(({ id }) => chats.ofTab(id)?.name);
  expect(new Set(names).size).toBe(21);
  expect(names[9]).toBe('Login page, the one started tenth');
  expect(names[20]).toBe('Login page, number 21 by age');
});

it('tells chats that sound the same apart by their project when that is enough', async () => {
  const { world, list } = setup();
  world.tabs = [LOGIN, { ...forkOf(LOGIN), chat: 'login page!', project: 'shop' }];
  expect((await list()).slice(0, 2)).toEqual([
    '1. Login page in website (project website): idle',
    '2. login page! in shop (project shop): idle',
  ]);
});

it('says what a stopped chat waits for, never that it has finished', async () => {
  const { world, sources, chats, list } = setup();
  const line = 'Claude usage limit reached. Carries on by itself at 3:05 PM.';
  world.tabs = [LOGIN];
  world.waits.set(LOGIN.id, line);
  const target = { chatId: LOGIN.chatId, subChatId: LOGIN.id };
  const waiting = { key: `limit:${LOGIN.id}`, title: LOGIN.chat, detail: line, target };
  sources.gather = async () => ({
    needs: [],
    older: [],
    brief: { working: [waiting], finished: [], quiet: [] },
  });
  expect((await list())[0]).toBe(`1. Login page (project website): ${line}`);
  expect(chats.find('login')).toBe(`1. Login page (project website): ${line}`);
});
