import { describe, expect, it } from 'vitest';
import {
  clausesOf,
  isEcho,
  isEnd,
  isFiller,
  isNo,
  isOneOf,
  isOrdered,
  isUndo,
  isYes,
  type Named,
} from './words';

describe('short answers', () => {
  it.each(['Yes.', 'Yeah, go ahead please.', 'OK, send it.', 'Sure, do it.', 'Oui.', 'Please do.'])(
    'hears %j as a yes to sending',
    (text) => expect(isYes(text, 'send')).toBe(true),
  );

  it.each(['Yes, but change the name.', 'Stop.', 'Send it to docs.', 'No.', ''])(
    'does not hear %j as a yes to sending',
    (text) => expect(isYes(text, 'send')).toBe(false),
  );

  it('takes "stop" as a yes only to stopping', () => {
    expect(isYes('Stop it.', 'stop')).toBe(true);
    expect(isYes('Send it.', 'stop')).toBe(false);
  });

  it('knows a no, a goodbye and a noise from the start of a longer thought', () => {
    expect([isNo('No, don’t send it.'), isNo('No new tables, please.')]).toEqual([true, false]);
    expect([isEnd('That’s all, thank you.'), isEnd('That’s all of them?')]).toEqual([true, false]);
    expect(['Mm-hm.', 'Uh-huh.', 'Right, and payments?'].map(isFiller)).toEqual([
      true,
      true,
      false,
    ]);
  });

  it('takes back early only on words that can mean nothing else', () => {
    expect([isUndo('no wait', false), isUndo('stop', false)]).toEqual([true, false]);
    expect([isUndo('Stop.', true), isUndo('Stop the search one.', true)]).toEqual([true, false]);
  });
});

it('knows an offered answer however it is said', () => {
  expect(isOneOf('Er, SQLite please.', ['Postgres', 'SQLite'])).toBe(true);
  expect(isOneOf('Not SQLite', ['Postgres', 'SQLite'])).toBe(false);
});

describe('isEcho', () => {
  const saying = 'Payments asks whether to use Postgres. Send it?';
  it.each([
    ['asks whether to use Postgres', true],
    ['payments asks whether to use post grass', true],
    ['send it', true],
    ['yes', false],
    ['use the cheaper one instead', false],
  ])('%j: %s', (heard, echo) => expect(isEcho(heard, saying)).toBe(echo));
});

const PAYMENTS: Named = { name: 'Payments API', also: 'shop' };
const DOCS: Named = { name: 'Docs refresh', also: 'website' };
const CHATS = [PAYMENTS, DOCS];
const PROJECTS: Named[] = [{ name: 'shop' }, { name: 'website' }];

/** Whether this goes without a question. `open`: every chat there is. */
function goes(text: string, said: string, who = PAYMENTS, open = CHATS): boolean {
  const others = open.filter((other) => other !== who);
  return isOrdered('send', text, clausesOf(said, [...open, ...PROJECTS]), {
    who,
    others,
    known: others,
  });
}

describe('a message that needs no question', () => {
  it.each([
    ['Use SQLite', 'Tell payments to use SQLite.'],
    ['use the SQLite one', 'Okay, can you please tell the payments one to use SQLite one, thanks?'],
    ["We can't use Postgres", "Tell the shop payments chat that we can't use Postgres."],
    ["Don't merge it", "Tell payments don't merge it. Thank you."],
    ['Check the tests', 'Please tell payments please check the tests.'],
    ['SQLite', 'Reply SQLite to payments.'],
    ['SQLite', 'Answer payments with SQLite.'],
    ['is it done?', 'Ask payments is it done?'],
    ['use version 1.5 and tell me', 'What needs me? Tell payments to use version 1.5 and tell me.'],
  ])('%j from %j', (text, said) => expect(goes(text, said)).toBe(true));

  it('sends to each of two chats named in one breath', () => {
    const said = 'Tell the docs one yes, and tell payments to use SQLite.';
    expect([goes('yes', said, DOCS), goes('use SQLite', said)]).toEqual([true, true]);
    expect([goes('yes', said), goes('use SQLite', said, DOCS)]).toEqual([false, false]);
  });
});

describe('a message that is read out first', () => {
  it.each([
    // No order, or no chat.
    ['SQLite', 'SQLite.'],
    ['yes', 'Yes to payments.'],
    ['Postgres', 'Does payments want Postgres?'],
    ['Postgres', 'Okay, what does payments want?'],
    ['Postgres', 'Payments is still on Postgres.'],
    ['Postgres', 'Tell payments Postgres?'],
    ['drop it', 'Would you tell payments to drop it?'],
    ['use SQLite', 'Tell the shop one to use SQLite.'],
    ['SQLite', 'Tell it SQLite.'],
    ['Drop the table', 'Tell payments the second one.'],
    ['Postgres', 'Tell payments yes.'],
    // More, fewer or other words, or the same ones in another order.
    ['', 'Tell payments something.'],
    ['Use SQLite and drop the old table', 'Tell payments to use SQLite.'],
    ['drop the table', 'Tell payments to keep the table.'],
    ['merge', 'Tell payments to merge once the tests pass.'],
    ['drop the page', 'Tell payments to drop the thank you page.'],
    ['use SQLite not Postgres', 'Tell payments to use Postgres not SQLite.'],
    ['use C', 'Tell payments to use C++.'],
    // A lost no.
    ['use Postgres', "Tell payments we can't use Postgres."],
    ['drop the table', "Tell payments it shouldn't drop the table."],
    ['drop the table', 'Tell payments to never drop the table.'],
    ['drop the table', "Don't go and tell payments to drop the table."],
    ['drop the table', "Tell payments to drop the table, no, don't."],
    ['drop the table', 'Tell payments to drop the table. No, wait.'],
    ['drop the table', 'Tell payments to drop the table. Ask me first.'],
    // Spread over two sentences, or two thoughts.
    ['use SQLite', 'Tell payments. Use SQLite.'],
    ['use SQLite', 'Use SQLite.\nTell payments.'],
    ['use SQLite', 'Tell payments to\nuse SQLite'],
    // Another chat is named too.
    ["don't touch the docs folder", "Tell payments don't touch the docs folder."],
    ['docs', 'Send docs to payments.'],
    ['yes', 'Say yes to payments and to docs.'],
    ['docs to talk', 'Tell docs to talk to payments.'],
    // Two orders for one chat, of which only one would go.
    ['Postgres', 'Tell payments Postgres. Tell payments SQLite.'],
  ])('%j from %j', (text, said) => expect(goes(text, said)).toBe(false));

  it('never takes a "don\'t" for part of a chat\'s name', () => {
    const deploy = { name: "Don't deploy yet" };
    expect(goes('merge', "Tell deploy don't merge.", deploy, [deploy])).toBe(false);
    expect(goes("don't merge", "Tell deploy don't merge.", deploy, [deploy])).toBe(true);
  });

  it('is asked about when the name fits another tab, unless the tab was named', () => {
    const [ledger, refunds] = ['Ledger', 'Refunds'].map((tab) => ({ name: `Payments, ${tab}` }));
    const open = [ledger, refunds];
    expect(goes('run it', 'Tell payments to run it.', ledger, open)).toBe(false);
    expect(goes('run it', 'Tell payments refunds to run it.', ledger, open)).toBe(false);
    expect(goes('run it', 'Tell payments refunds to run it.', refunds, open)).toBe(true);
  });
});

it.each([
  ['Stop the payments one.', true],
  ['Can you stop payments please?', true],
  ['Stop payments using SQLite.', false],
  ['Tell payments to stop using SQLite.', false],
  ["Don't stop payments.", false],
  ['Stop payments and docs.', false],
  ['Stop it.', false],
])('stops the chat at once on %j: %s', (said, isStopped) => {
  const others = [DOCS];
  const clauses = clausesOf(said, CHATS);
  expect(isOrdered('stop', '', clauses, { who: PAYMENTS, others, known: others })).toBe(isStopped);
});

it.each([
  ['Start a new chat in the shop project to fix the menu.', true],
  ['Start a chat to fix the menu in shop.', true],
  ['Start a chat to fix the menu.', false],
  ['Start a chat in shop to fix the menu and the footer.', false],
  ['Start a chat in shop to fix the menu like website.', false],
  ['Tell shop to fix the menu.', false],
])('starts a chat at once on %j: %s', (said, isStarted) => {
  const [shop, ...others] = PROJECTS;
  const clauses = clausesOf(said, [...CHATS, ...PROJECTS]);
  expect(isOrdered('start', 'fix the menu', clauses, { who: shop, others, known: others })).toBe(
    isStarted,
  );
});
