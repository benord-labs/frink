import { describe, expect, it } from 'vitest';
import { ASKS, botItem } from '../../../tests/fixtures/bot';
import { botAsk, newsLines, overIds, waitingItem } from './bot';

const line = (change: Parameters<typeof botItem>[0]) => botAsk({ items: [botItem(change)] })?.line;

describe('what waits, read out', () => {
  it('names the app, what it would send, and ends with the question', () => {
    expect(botAsk({ items: [ASKS] })).toEqual({
      id: `bot:job-ask:waiting:${ASKS.at}`,
      line: 'Stockroom says a lamp just came up for £12. It would send: Hi! Is the brass lamp still around? I can pick it up tonight. Message the seller. Shall I?',
      ask: null,
      inChat: true,
    });
  });

  it('leaves to the screen what cannot be read aloud', () => {
    const ask = { state: 'waiting', ask: 'permission' } as const;
    expect(line({ ...ask, preview: '```\ncode\n```' })).toContain(
      'What it would send is on screen.',
    );
  });

  it('asks its question, and sends the person to the computer for what needs its page', () => {
    const own = { app: null, state: 'needs_you' } as const;
    expect(line({ ...own, ask: 'question', question: 'What price?' })).toBe('What price?');
    expect(line({ ...own, ask: 'sign_in', question: 'I need to sign in.' })).toBe(
      'I need to sign in. Sign in on your computer, and I’ll carry on.',
    );
  });

  it('is nothing when nothing waits', () => {
    expect(botAsk(undefined)).toBeNull();
    expect(line({ state: 'done' })).toBeUndefined();
  });
});

it('says what ended since, once, and an app’s news in the app’s name', () => {
  const before = { items: [botItem({ id: 'old', summary: 'Old.' }), ASKS] };
  const now = {
    items: [
      ...before.items,
      botItem({ id: 'posted', summary: 'It’s up for £20.' }),
      botItem({ id: 'news', isNews: true, summary: 'You bought a lamp for £12' }),
      botItem({ id: 'dropped', state: 'cancelled' }),
    ],
  };
  expect(newsLines(now, overIds(before))).toEqual([
    'It’s up for £20.',
    'Stockroom says: You bought a lamp for £12',
  ]);
  expect(newsLines(now, overIds(now))).toEqual([]);
});

it('reads the same first question as the message box, then advances when it is answered', () => {
  const first = botItem({
    id: 'blue',
    state: 'needs_you',
    ask: 'question',
    question: 'Blue shop?',
  });
  const second = { ...first, id: 'red', question: 'Red shop?' };
  expect(waitingItem({ items: [first, second] })?.id).toBe('blue');
  expect(waitingItem({ items: [{ ...first, state: 'running' }, second] })?.id).toBe('red');
});
