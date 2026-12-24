import { beforeEach, expect, it, vi } from 'vitest';
import type { TrayLive } from '../../../windows/tray/model';
import { type News, newsLine, watchNews } from './news';

type Live = Pick<TrayLive, 'permissions' | 'questions' | 'working'>;

/** Chats as Frink's own window sees them. Change `live` and `busy`, then let a look pass. */
function setup(first: Partial<Live> = {}) {
  const live: Live = { permissions: [], questions: [], working: [], ...first };
  const world = {
    live,
    busy: new Set<string>(),
    failed: new Set<string>(),
  };
  const listeners = new Set<(event: { subChatId: string }) => void>();
  const news: News[] = [];
  const stop = watchNews(
    {
      onCompletion(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      live: () => world.live,
      isBusy: (id) => world.busy.has(id),
      hasFailed: (id) => world.failed.has(id),
      waitOf: async () => null,
    },
    (item) => news.push(item),
  );
  return {
    world,
    news,
    stop,
    listeners,
    complete: (subChatId: string) => {
      for (const listener of listeners) listener({ subChatId });
    },
    look: (times = 1) => vi.advanceTimersByTime(times * 2_000),
  };
}

const chat = (subChatId: string) => ({ chatId: `chat-${subChatId}`, subChatId });
const working = (subChatId: string) => ({ ...chat(subChatId), held: false, activity: '' });

beforeEach(() => {
  vi.useFakeTimers();
});

it('says a chat finished only once it has stayed quiet', () => {
  const { world, news, complete, look } = setup();
  complete('a');
  world.busy.add('a');
  look(3);
  expect(news).toEqual([]);
  world.busy.clear();
  look();
  expect(news).toEqual([]);
  look();
  expect(news).toEqual([{ subChatId: 'a', kind: 'finished' }]);
  look(5);
  expect(news).toHaveLength(1);
});

it('says a chat failed when it carried on after finishing, and then stopped with an error', () => {
  const { world, news, complete, look } = setup();
  complete('a');
  look();
  world.failed.add('a');
  look();
  expect(news).toEqual([{ subChatId: 'a', kind: 'failed' }]);
});

it('says a chat stopped with an error, and nothing for one the person stopped', () => {
  const { world, news, look } = setup({ working: [working('a'), working('b')] });
  world.failed.add('a');
  world.live = { ...world.live, working: [] };
  look();
  expect(news).toEqual([{ subChatId: 'a', kind: 'failed' }]);
});

it('reports new questions and permissions, but none that already waited at the start', () => {
  const { world, news, look, stop, listeners } = setup({ questions: [chat('old')] });
  world.live = {
    ...world.live,
    permissions: [{ ...chat('a'), requestId: 'r1' }],
    questions: [chat('old'), chat('b')],
  };
  look(2);
  expect(news).toEqual([
    { subChatId: 'a', kind: 'permission' },
    { subChatId: 'b', kind: 'question' },
  ]);
  stop();
  expect(listeners.size).toBe(0);
  world.live = { ...world.live, permissions: [{ ...chat('c'), requestId: 'r2' }] };
  look(2);
  expect(news).toHaveLength(2);
});

it('tells several things in as few words as it can', () => {
  const item = (name: string, kind: Parameters<typeof newsLine>[0][number]['kind'], asks = '') => ({
    name,
    kind,
    asks,
  });
  expect(newsLine([item('Payments', 'asks', 'Postgres or SQLite?')])).toBe(
    'Payments needs you: Postgres or SQLite?',
  );
  expect(
    newsLine([
      item('Docs', 'finished'),
      item('Search', 'finished'),
      item('Tests', 'finished'),
      item('Login', 'failed'),
      item('Payments', 'plan'),
      item('Menu', 'permission'),
    ]),
  ).toBe(
    '3 chats finished: Docs, Search and Tests. Login stopped with an error. 2 chats need you: Payments and Menu.',
  );
  expect(newsLine([item('Payments', 'plan')])).toMatch(/has a plan for you to read/);
  const limit = 'Claude usage limit reached. Carries on by itself at 3:05 PM.';
  const other = 'Codex usage limit reached. It resets at 6:00 PM.';
  expect(
    newsLine([
      item('Payments', 'waits', limit),
      item('Docs', 'waits', limit),
      item('Menu', 'waits', other),
    ]),
  ).toBe(`Payments and Docs: ${limit} Menu: ${other}`);
  expect(newsLine([])).toBe('');
});
