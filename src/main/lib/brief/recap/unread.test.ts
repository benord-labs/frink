import { expect, it } from 'vitest';
import type { ProseRow } from '../../db/repos/sub-chat-messages';
import { unreadReplies } from './unread';
import { ownLine } from './write';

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
    { messageId: 'm1', text: 'All done now.', failed: false, opening: 'All done now.' },
  ]);
});

it('says a turn was cut off when it left no words', () => {
  expect(unreadReplies([said(1, [], { failed: true })], undefined)).toEqual([
    { messageId: 'm1', text: 'Stopped before it finished.', failed: true },
  ]);
});

const TOTAL = 'The total is fixed when you order, ';
const PHONE = 'so a slow phone never pays a different amount.';
it.each([
  [
    'the next whole sentence',
    [TOTAL],
    [`${PHONE} Tests pass, e.g. on a phone.`],
    'Tests pass, e.g. on a phone.',
  ],
  ['the next whole line', [TOTAL], [`${PHONE}\n\n- Tests pass.`], 'Tests pass.'],
  ['the next part', [TOTAL], [PHONE, 'Tests pass.'], 'Tests pass.'],
  ['all of a last sentence read part way', ['Hi. ', TOTAL], [PHONE], TOTAL + PHONE],
  ['that sentence over a heading', [TOTAL], [`${PHONE}\n\n## New in v2.0`], TOTAL + PHONE],
  ['that sentence over code', [TOTAL], [`${PHONE}\n\n\`\`\`ts\nPay.now();\n\`\`\``], TOTAL + PHONE],
  ['that sentence over e.g.', [TOTAL], ['e.g. on a phone.'], `${TOTAL}e.g. on a phone.`],
  ['that sentence over a name after e.g.', [TOTAL], ['e.g. Rex.'], `${TOTAL}e.g. Rex.`],
  ['the words under a heading', ['It works.'], ['\n\n## Next\n\nShip it.'], 'Ship it.'],
  ['the last sentence before code', ['It works.'], ['\n\n```ts\nPay.now();\n```'], 'It works.'],
  [
    'what follows a sentence read to its end',
    ['It works.'],
    [' Shipping it now'],
    'Shipping it now',
  ],
  ['what follows a sentence read but for its stop', ['It works'], ['.\n\nAll done'], 'All done'],
])('makes its own line from %s', (_case, read, unread, line) => {
  const chars = read.join('').length;
  const replies = unreadReplies([said(1, [read.join('') + unread[0], ...unread.slice(1)])], {
    messageId: 'm1',
    seq: 1,
    chars,
    failed: false,
  });
  // The full rest still goes to Claude, half a sentence included.
  expect(replies.map(({ text }) => text)).toEqual([unread.join('\n').trim()]);
  const chat = { chatId: 'c', subChatId: 's', name: 'Chat', accountId: null, messageId: 'm1' };
  expect(ownLine({ ...chat, replies }).map(({ text }) => text)).toEqual([line]);
});
