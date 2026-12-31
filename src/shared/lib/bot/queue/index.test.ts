import { expect, it } from 'vitest';
import { clock } from '../clock';
import { repliesAt } from '../replies';
import {
  askWords,
  asksOf,
  isLongAsk,
  outsideQueue,
  queueOf,
  queueTitle,
  withoutWords,
  withWords,
} from '.';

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

it('says when an answer goes that waits for its time', () => {
  const beginsAt = new Date(2026, 5, 10, 9, 2).getTime();
  expect(queueOf([{ ...ITEMS[1], beginsAt }])).toEqual([
    { id: 'red', words: 'Stockroom: List the red phone', when: repliesAt(beginsAt) },
  ]);
});

it('says that a job waits for the usage limit, and when it is tried next', () => {
  const heldUntil = new Date(2026, 5, 10, 15, 1).getTime();
  const job = { ...ITEMS[2], beginsAt: heldUntil + 1, heldUntil };
  expect(queueOf([job], new Date(2026, 5, 10, 9))).toEqual([
    {
      id: 'rain',
      words: 'Look up the weather',
      when: `Usage limit, next try ${clock(new Date(heldUntil))}`,
    },
  ]);
  // A weekly limit may reset days from now.
  const [{ when }] = queueOf([job], new Date(2026, 5, 7, 9));
  expect(when).toBe(`Usage limit, next try Wed ${clock(new Date(heldUntil))}`);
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

it('keeps same-title questions distinct, and shows the next once the first is answered', () => {
  const questions = ['Does the blue shop need it?', 'Does the red shop need it?'].map(
    (question, n) => ({
      id: `shop-${n}`,
      title: 'Check the shop',
      state: 'needs_you' as const,
      ask: 'question' as const,
      question,
    }),
  );
  expect(asksOf(questions).map(askWords)).toEqual(questions.map(({ question }) => question));
  expect(asksOf(questions)[0].id).toBe('shop-0');
  const after = [{ ...questions[0], state: 'queued' as const }, questions[1]];
  expect(asksOf(after)[0].id).toBe('shop-1');
  expect(outsideQueue(questions, 'shop-0')).toEqual([questions[1]]);
  expect(askWords({ ...questions[0], state: 'waiting' })).toBe('Check the shop. Shall I?');
  expect(askWords({ ...questions[0], question: null })).toBe('I need you for “Check the shop”.');
  expect(asksOf()).toEqual([]);
  const asked = ['Blue?', 'Blue? '.repeat(40), 'Which?\nRed\nBlue', 'Which?\nRed\nBlue\nGreen'];
  expect(asked.map(isLongAsk)).toEqual([false, true, false, true]);
});

it('takes off a question exactly what it had added below it', () => {
  const question = 'Shall I answer Ana?';
  const preview = 'To: Ana\n\nFriday at 10?\n\nThanks!';
  const both = withWords({ question, preview });
  expect(both).toBe('Shall I answer Ana?\nTo: Ana\nFriday at 10?\n\nThanks!');
  expect(withoutWords({ question: both, preview })).toBe(question);
  // From a computer that adds nothing, or with nothing to add.
  expect(withoutWords({ question, preview })).toBe(question);
  expect(withoutWords({ question: both, preview: null })).toBe(both);
  expect(withWords({ question, preview: null })).toBe(question);
  expect(withWords({ question: null, preview })).toBeNull();
});
