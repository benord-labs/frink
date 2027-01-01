import { describe, expect, it } from 'vitest';
import type { MobileBotItem } from '@frink/shared/types/remote/mobile-bot';
import { appNews, itemWords, pageAsk, resultLink } from './words';

const ITEM: MobileBotItem = {
  id: 'job-1',
  at: 0,
  app: { id: 'stockroom', name: 'Stockroom' },
  title: 'List the lamp',
  says: null,
  preview: null,
  state: 'waiting',
  summary: null,
  proofLink: null,
  hasPicture: false,
  ask: 'permission',
  question: null,
  always: null,
  said: null,
  doing: null,
};
const item = (change: Partial<MobileBotItem>): MobileBotItem => ({ ...ITEM, ...change });

describe('appNews', () => {
  it('uses the app’s own words when it has any', () => {
    expect(appNews(item({ says: 'you bought a lamp' }))).toBe('says you bought a lamp');
  });

  it('leaves an app’s news to the words under it', () => {
    expect(appNews(item({ isNews: true, state: 'done' }))).toBe('says');
  });

  it('says what the app wants, by how far it got', () => {
    expect(appNews(ITEM)).toBe('has a job for me');
    expect(appNews(item({ state: 'running' }))).toBe('asked: List the lamp');
    expect(appNews(item({ state: 'done' }))).toBe('asked for this');
  });
});

describe('itemWords', () => {
  it.each([
    [{}, 'List the lamp. Shall I?'],
    [{ state: 'needs_you', question: 'What price?' }, 'What price?'],
    [
      { state: 'needs_you', question: 'Send it?\nTo: Ana\nHi!', preview: 'To: Ana\n\nHi!' },
      'Send it?',
    ],
    [{ state: 'needs_you' }, 'I need you for “List the lamp”.'],
    [{ state: 'done', summary: 'It’s up for £20.' }, 'It’s up for £20.'],
    [{ state: 'done' }, 'Done: List the lamp.'],
    [{ state: 'failed' }, 'I couldn’t finish “List the lamp”.'],
    [
      { state: 'failed', summary: 'The site was down.' },
      'I couldn’t finish “List the lamp”. The site was down.',
    ],
    [{ state: 'cancelled', said: 'no' }, 'OK, skipped: List the lamp.'],
    [
      { state: 'cancelled', said: 'no', question: 'It has a crack. Message them?' },
      'OK, I’ll leave it. I had asked: It has a crack. Message them?',
    ],
    [{ state: 'cancelled' }, 'Stopped: List the lamp.'],
    [
      { app: null, state: 'failed', says: 'You bought a lamp' },
      'I couldn’t finish “List the lamp” for: You bought a lamp.',
    ],
    [
      { app: null, state: 'cancelled', says: 'You bought a lamp' },
      'Stopped: List the lamp for: You bought a lamp.',
    ],
    [{ state: 'running' }, null],
    [{ state: 'queued' }, null],
  ] satisfies [Partial<MobileBotItem>, string | null][])('%j', (change, words) => {
    expect(itemWords(item(change))).toBe(words);
  });
});

describe('pageAsk', () => {
  it('sends the person to the computer only for what the page itself settles', () => {
    expect(pageAsk({ state: 'needs_you', ask: 'sign_in' })).toContain('on your computer');
    expect(pageAsk({ state: 'needs_you', ask: 'human_check' })).toContain('on your computer');
    expect(pageAsk({ state: 'needs_you', ask: 'warning' })).toContain('on your computer');
    expect(pageAsk({ state: 'needs_you', ask: 'question' })).toBeNull();
    expect(pageAsk({ state: 'waiting', ask: 'permission' })).toBeNull();
    expect(pageAsk({ state: 'done', ask: null })).toBeNull();
  });
});

it('links to a result only where it is a web page', () => {
  const proofLink = 'https://market.example/lamps/1';
  expect(resultLink({ proofLink })).toBe(proofLink);
  expect(resultLink({ proofLink: 'file:///srv/stockroom/lamp.png' })).toBeNull();
  expect(resultLink({ proofLink: null })).toBeNull();
});
