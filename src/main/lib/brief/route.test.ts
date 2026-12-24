import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BriefRow } from '../../../shared/types/brief';
import * as oneShot from '../claude/one-shot';
import * as credentials from '../credentials';
import * as database from '../db';
import { chats, claudeCodeCredentials } from '../db/schema';
import { freshDb } from '../db/test-utils/fresh-db';
import { askForRoute, checkRoute } from './route';
import { savePlainWords } from './store';

function row(id: string, chat: string, title: string, options: string[]): BriefRow {
  return {
    key: `ask:${id}`,
    kind: 'ask',
    chatId: id,
    subChatId: id,
    chat,
    project: null,
    title,
    why: null,
    options,
    since: 0,
    reply: { messageId: 'm', textHash: id },
    target: { chatId: id },
  };
}

const NAV = row('nav', 'Navigation', 'Which feature first?', ['Usage limits', 'Leave both']);
const SHOP = row('shop', 'Umbrella company', 'Start the shop builder?', ['Start it', 'Not yet']);
const REPOS = row('repos', 'Repos', 'Upgrade the other repos too?', ['Yes', 'Skip']);
const PLAN = {
  ...row('plan', 'Search', 'Has a plan', ['Approve the plan']),
  kind: 'plan' as const,
};

type Part = [id: number, answer: string];
const split = (text: string, parts: Part[], unmatched = '') =>
  checkRoute(text, NAV.key, [NAV, SHOP, REPOS], {
    answers: parts.map(([id, answer]) => ({ id, answer })),
    unmatched,
  });

describe('checkRoute', () => {
  it('is sure when each part is typed words and each other chat was named', () => {
    const parts: Part[] = [
      [0, 'usage limits first'],
      [1, 'yes'],
    ];
    expect(split('Usage limits first, and yes to the shop builder.', parts)).toEqual({
      answers: [
        { rowKey: NAV.key, text: 'usage limits first' },
        { rowKey: SHOP.key, text: 'yes' },
      ],
      unmatched: '',
      sure: true,
    });
  });

  it.each<[string, string, Part[], string?]>([
    ['a refusal was left out', 'don’t start the shop builder', [[1, 'start']]],
    ['an option was picked for them', 'yes to the shop builder', [[1, 'Start it']]],
    [
      'a chat was not named',
      'yes to both',
      [
        [0, 'yes'],
        [1, 'yes'],
      ],
    ],
    ['some words fit no chat', 'yes to the shop, book a dentist', [[1, 'yes']], 'book a dentist'],
  ])('asks first when %s', (_why, text, parts, unmatched) => {
    expect(split(text, parts, unmatched)).toMatchObject({
      sure: false,
      unmatched: unmatched ?? '',
    });
  });

  it.each<[string, Part[], string?]>([
    ['made-up words', [[1, 'Yes, and use the blue theme']]],
    ['a chat it was not given', [[7, 'yes']]],
    [
      'two answers for one chat',
      [
        [1, 'yes'],
        [1, 'later'],
      ],
    ],
    ['made-up leftovers', [[1, 'yes']], 'call the dentist'],
    ['no answer at all', [], 'yes to the shop, later'],
  ])('refuses %s', (_why, parts, unmatched) => {
    expect(split('yes to the shop, later', parts, unmatched)).toBeNull();
  });
});

describe('askForRoute', () => {
  const TEXT = 'usage limits first, yes to the shop builder and approve the plan';
  const structured = { answers: [{ id: 1, answer: 'yes' }], unmatched: '' };
  const stub = () => vi.spyOn(oneShot, 'askClaudeOnce').mockResolvedValue({ text: '', structured });
  let ask: ReturnType<typeof stub>;

  beforeEach(() => {
    const db = freshDb();
    vi.spyOn(database, 'getDatabase').mockReturnValue(db);
    db.insert(claudeCodeCredentials)
      .values([
        { id: 'work', type: 'claude-code' },
        { id: 'other', type: 'codex' },
      ])
      .run();
    db.insert(chats)
      .values([
        { id: 'nav', accountId: 'other', provider: 'codex' },
        { id: 'shop', accountId: 'work', provider: 'claude-code' },
      ])
      .run();
    vi.spyOn(credentials, 'getClaudeCodeTokenById').mockImplementation(async (id) => ({
      token: id,
      label: null,
      isApiKey: false,
      type: 'claude-code',
    }));
    ask = stub();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('asks once, on a waiting Claude chat’s login, and never offers a plan', async () => {
    const route = await askForRoute(TEXT, NAV.key, [NAV, PLAN, SHOP]);

    expect(route?.answers).toEqual([{ rowKey: SHOP.key, text: 'yes' }]);
    expect(ask).toHaveBeenCalledOnce();
    const [login, prompt] = ask.mock.calls[0] ?? [];
    expect(login?.token).toBe('work');
    expect(JSON.parse((await prompt) ?? '')).toMatchObject({
      typed: TEXT,
      chats: [
        { id: 0, chat: 'Navigation', open: true },
        { id: 1, chat: 'Umbrella company', open: false },
      ],
    });
  });

  it('asks nobody when only the open chat could answer, or Claude’s help is off', async () => {
    expect(await askForRoute(TEXT, NAV.key, [NAV, PLAN])).toBeNull();
    savePlainWords(false);
    expect(await askForRoute(TEXT, NAV.key, [NAV, SHOP])).toBeNull();
    expect(ask).not.toHaveBeenCalled();
  });

  it('gives up after eight seconds, on no answer, and with no Claude login', async () => {
    ask.mockResolvedValue(null);
    expect(await askForRoute(TEXT, NAV.key, [NAV, SHOP])).toBeNull();

    ask.mockRestore();
    // NAV and REPOS have no Claude login, and there is no default one.
    expect(await askForRoute(TEXT, NAV.key, [NAV, REPOS])).toBeNull();

    vi.useFakeTimers();
    vi.spyOn(oneShot, 'askClaudeOnce').mockReturnValue(new Promise(() => undefined));
    const route = askForRoute(TEXT, NAV.key, [NAV, SHOP]);
    await vi.advanceTimersByTimeAsync(8_000);
    expect(await route).toBeNull();
  });
});
