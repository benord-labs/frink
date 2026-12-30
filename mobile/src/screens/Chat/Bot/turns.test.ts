import type { BotJobState } from '@frink/shared/types/bot';
import { describe, expect, it } from 'vitest';
import type { PendingMessage } from '../../../lib/chat/pending';
import { eagerWork, groupTurns, openOn } from './turns';

const message = (id: string, role: 'user' | 'assistant', at?: number): PendingMessage => ({
  id,
  role,
  text: id,
  at,
});
const outline = (turns: ReturnType<typeof groupTurns>) =>
  turns.map(({ id, at, messages }) => [id, at, messages.map((each) => each.id)]);

describe('groupTurns', () => {
  it('keeps replies with what they answer, at the time the first one began', () => {
    const messages = [
      message('u1', 'user'),
      message('a1', 'assistant', 10),
      message('a2', 'assistant', 20),
      message('u2', 'user'),
      message('a3', 'assistant', 30),
    ];
    expect(outline(groupTurns(messages, new Map()))).toEqual([
      ['u1', 10, ['u1', 'a1', 'a2']],
      ['u2', 30, ['u2', 'a3']],
    ]);
  });

  it('makes a turn of replies whose question is not loaded', () => {
    expect(outline(groupTurns([message('a1', 'assistant', 10)], new Map()))).toEqual([
      ['a1', 10, ['a1']],
    ]);
  });

  it('starts a turn at a sub-agent’s news, as the bot answers that too', () => {
    const agent = {
      chatId: 'c1',
      subChatId: 's1',
      title: 'Clean lamp photo',
      provider: 'Codex',
      state: 'done',
    } as const;
    const step = { type: 'tool', id: 'ask', name: 'ask_agent', state: 'completed' } as const;
    const asked = { ...message('a1', 'assistant', 10), parts: [{ ...step, agent }] };
    const news = {
      ...message('n1', 'assistant'),
      parts: [{ ...step, agent: { ...agent, isNews: true } }],
    };
    const messages = [message('u1', 'user'), asked, news, message('a2', 'assistant', 90)];
    expect(outline(groupTurns(messages, new Map()))).toEqual([
      ['u1', 10, ['u1', 'a1']],
      ['n1', 90, ['n1', 'a2']],
    ]);
  });

  it('places a reply still being written by when it was first seen', () => {
    const messages = [message('u1', 'user'), message('a1', 'assistant')];
    expect(groupTurns(messages, new Map([['u1', 50]]))[0].at).toBe(50);
    expect(groupTurns(messages, new Map())[0].at).toBeNull();
    messages[1].at = 40;
    expect(groupTurns(messages, new Map([['u1', 50]]))[0].at).toBe(40);
  });
});

describe('what the chat opens on', () => {
  const item = (id: string, state: BotJobState) => ({ id, state });
  const items = [item('old', 'waiting'), item('ask', 'needs_you'), item('new', 'done')];

  it('keeps the first ask on the message box, else opens on what is new or the end', () => {
    expect(openOn({ items, news: 'new' }, undefined)).toBeNull();
    expect(openOn({ items, news: 'new' }, 'old')).toBeNull();
    expect(openOn({ items, news: 'new' }, 'ask')).toBe('ask');
    expect(openOn({ items: items.slice(2), news: 'new' }, undefined)).toBe('new');
    expect(openOn({ items: items.slice(2), news: null }, undefined)).toBeNull();
  });

  it('is what the alert was about, or the end for one about a message', () => {
    expect(openOn({ items, news: null }, 'new')).toBe('new');
    expect(openOn({ items, news: 'new' }, null)).toBeNull();
  });
});

it('fetches unasked the pictures of what waits for a yes and of the newest results', () => {
  const item = (id: string, state: BotJobState, hasPicture: boolean) => ({ id, state, hasPicture });
  const results = ['r1', 'r2', 'r3', 'r4'].map((id) => item(id, 'done', true));
  const items = [item('asks', 'waiting', false), ...results, item('plain', 'done', false)];
  expect([...eagerWork(items)]).toEqual(['asks', 'r2', 'r3', 'r4']);
});
