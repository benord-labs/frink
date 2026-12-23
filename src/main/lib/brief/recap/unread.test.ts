import { expect, it } from 'vitest';
import type { ProseRow } from '../../db/repos/sub-chat-messages';
import { unreadReplies } from './unread';

const said = (seq: number, texts: string[], extra: Partial<ProseRow> = {}): ProseRow => ({
  seq,
  messageId: `m${seq}`,
  role: 'assistant',
  texts,
  chars: texts.join('').length,
  failed: false,
  ...extra,
});
const words = (...input: Parameters<typeof unreadReplies>) =>
  unreadReplies(...input).map(({ text }) => text);

it('tells only what was added to a reply that was already read', () => {
  // The rocket is one character to SQLite and two to JavaScript.
  const rows = [said(1, ['Started it 🚀', 'The tests passed.'])];
  expect(words(rows, { messageId: 'm1', seq: 1, chars: 12, failed: false })).toEqual([
    'The tests passed.',
  ]);
});

it('tells every later reply by its last words, and nothing the person wrote', () => {
  const rows = [
    said(1, ['Read before.']),
    said(2, ['Do the next one'], { role: 'user' }),
    said(3, ['Looking at it.', 'Fixed.']),
    said(4, []),
    said(5, ['Also done.']),
  ];
  expect(words(rows, { messageId: 'm1', seq: 1, chars: 12, failed: false })).toEqual([
    'Fixed.',
    'Also done.',
  ]);
  expect(words(rows, undefined)).toEqual(['Read before.', 'Fixed.', 'Also done.']);
});

it('tells the newest reply of a chat rolled back past what was read', () => {
  const rows = [said(1, ['Another way.']), said(2, ['Done another way.'])];
  const point = { messageId: 'gone', seq: 1, chars: 900, failed: false };
  expect(words(rows, point)).toEqual(['Done another way.']);
});

it('does not call words a problem that came after a failure already read', () => {
  const rows = [said(1, ['Stopped.', 'All done now.'], { failed: true })];
  const read = { messageId: 'm1', seq: 1, chars: 8, failed: true };
  expect(unreadReplies(rows, read)).toEqual([
    { messageId: 'm1', text: 'All done now.', failed: false },
  ]);
});

it('says a turn was cut off when it left no words', () => {
  expect(unreadReplies([said(1, [], { failed: true })], undefined)).toEqual([
    { messageId: 'm1', text: 'Stopped before it finished.', failed: true },
  ]);
});
