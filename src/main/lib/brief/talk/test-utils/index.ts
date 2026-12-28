import { vi } from 'vitest';
import type { BriefLine, BriefRow } from '../../../../../shared/types/brief';
import type { GatheredRow, OpenTab } from '../../gather';
import type { ChatSources } from '../chats';
import type { Hands } from '../live/hands';

function tab(id: string, chat: string, project = 'shop'): OpenTab {
  return {
    id,
    name: null,
    chatId: `chat-${id}`,
    chat,
    project,
    mode: 'agent',
    at: 1,
    updatedAt: new Date(1),
    createdAt: new Date(1),
    projectPath: `/${project}`,
    taskId: null,
    accountId: null,
    provider: 'claude-code',
    worktreePath: null,
    worktreeHistory: null,
    baseBranch: null,
    prUrl: null,
    isBotHome: false,
  };
}

/** A copy of a chat, as forking it makes: the same names, begun later. */
export const forkOf = (tab: OpenTab): OpenTab => ({
  ...tab,
  id: `${tab.id}-fork`,
  chatId: `${tab.chatId}-fork`,
  createdAt: new Date(2_000),
});

/** What a chat waits for. */
export function asks(
  { id, chatId, chat, project }: OpenTab,
  title: string,
  options: string[] = [],
): GatheredRow {
  const row: BriefRow = {
    key: `ask:${id}`,
    kind: 'ask',
    chatId,
    subChatId: id,
    chat,
    project,
    title,
    why: null,
    options,
    since: 1,
    reply: { messageId: `m-${id}`, textHash: 'h' },
    target: { chatId, subChatId: id },
  };
  return { row, action: { kind: 'send' }, taskId: null };
}

export const PAYMENTS = tab('pay', 'Payments API');
export const DOCS = tab('docs', 'Docs refresh', 'website');
export const SEARCH = tab('search', 'Search ranking');
export const LOGIN = tab('login', 'Login page', 'website');

/** Four made-up chats: two wait, one works, one is idle. Change `needs` to move them on. */
export function fakeChats() {
  const working: BriefLine = {
    key: 'w',
    title: SEARCH.chat,
    detail: 'Running the tests',
    target: { chatId: SEARCH.chatId, subChatId: SEARCH.id },
  };
  const world = {
    needs: [
      asks(PAYMENTS, 'Postgres or SQLite?', ['Postgres', 'SQLite']),
      asks(DOCS, 'Publish the draft?', ['Publish it', 'Not yet']),
    ],
    tabs: [PAYMENTS, DOCS, SEARCH, LOGIN],
    reply: 'All done.',
    /** What each stopped chat waits for, by tab. */
    waits: new Map<string, string>(),
  };
  const sources: ChatSources = {
    gather: async () => ({
      needs: world.needs,
      older: [],
      brief: { working: [working], finished: [], quiet: [] },
    }),
    tabs: () => world.tabs,
    projects: async () => [
      { id: 'p-shop', name: 'shop' },
      { id: 'p-website', name: 'website' },
    ],
    isWorking: (id) => id === SEARCH.id,
    waits: () => world.waits,
    read: () => ({ person: 'Tidy it up.', reply: world.reply }),
  };
  const hands = {
    check: vi.fn<Hands['check']>(
      async ({ id }) => world.needs.find(({ row }) => row.subChatId === id) ?? null,
    ),
    answer: vi.fn<Hands['answer']>(async () => undefined),
    message: vi.fn<Hands['message']>(async () => undefined),
    checkProject: vi.fn<Hands['checkProject']>(async () => undefined),
    start: vi.fn<Hands['start']>(async () => undefined),
    checkStop: vi.fn<Hands['checkStop']>(async () => undefined),
    stop: vi.fn<Hands['stop']>(async () => undefined),
  };
  return { world, sources, hands };
}
