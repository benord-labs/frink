import type { BotJobState } from '@frink/shared/types/bot';
import { describe, expect, it } from 'vitest';
import type { PendingMessage } from '../../../lib/chat/pending';
import { groupTurns, openOn } from './turns';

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

  it('is the newest that waits, else what is new, else the end', () => {
    expect(openOn({ items, news: 'new' }, undefined)).toBe('ask');
    expect(openOn({ items: items.slice(2), news: 'new' }, undefined)).toBe('new');
    expect(openOn({ items: items.slice(2), news: null }, undefined)).toBeNull();
  });

  it('is what the alert was about, or the end for one about a message', () => {
    expect(openOn({ items, news: null }, 'new')).toBe('new');
    expect(openOn({ items, news: 'new' }, null)).toBeNull();
  });
});
