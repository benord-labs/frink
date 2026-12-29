import { expect, it } from 'vitest';
import { outsideQueue, queueOf, queueTitle } from '.';

const ITEMS = [
  { id: 'now', state: 'running', title: 'Going now', app: null },
  { id: 'red', state: 'queued', title: 'List the red phone', app: { name: 'Stockroom' } },
  { id: 'rain', state: 'queued', title: 'Look up the weather', app: null },
] as const;

it('lists what the bot has yet to start, in its order, with the app that asked', () => {
  expect(queueOf([...ITEMS])).toEqual([
    { id: 'red', words: 'Stockroom: List the red phone' },
    { id: 'rain', words: 'Look up the weather' },
  ]);
});

it('says how many there are, and whose queue it is when it is not your own', () => {
  expect(queueTitle(2)).toBe('2 in queue');
  expect(queueTitle(1, 'Pip')).toBe('1 in queue for Pip');
});

it('keeps the queue out of the chat, but for the job the person came to see', () => {
  const ids = (shown: string | null) => outsideQueue([...ITEMS], shown).map(({ id }) => id);
  expect(ids(null)).toEqual(['now']);
  expect(ids('rain')).toEqual(['now', 'rain']);
});
