import { expect, it } from 'vitest';
import { findRows, type GoToGroup } from './find-rows';

function group(heading: string, labels: string[], keywords?: string): GoToGroup {
  const rows = labels.map((label) => ({ id: label, label, keywords, icon: null, go: () => {} }));
  return { heading, rows };
}

const GROUPS = [
  group('Apps', ['Stockroom']),
  group('Chats', ['Restock the shelves', 'Fix the stock count', 'Stop the leak', 'Old notes']),
  group('Settings', ['Appearance'], 'theme dark'),
];

const found = (query: string, groups = GROUPS) =>
  findRows(groups, query).map(({ heading, rows }) => [heading, ...rows.map(({ label }) => label)]);

it('puts the best match first in each group: a name that starts with it, then a word, then any part', () => {
  expect(found('sto')).toEqual([
    ['Apps', 'Stockroom'],
    ['Chats', 'Stop the leak', 'Fix the stock count', 'Restock the shelves'],
  ]);
});

it('leads with the group that holds the best match', () => {
  expect(found('fix').map(([heading]) => heading)).toEqual(['Chats']);
  expect(found('st').map(([heading]) => heading)).toEqual(['Apps', 'Chats']);
  expect(found('old')[0]).toEqual(['Chats', 'Old notes']);
});

it('finds a row by its other words, after rows whose names match', () => {
  const groups = [...GROUPS, group('Projects', ['Dark matter'])];
  expect(found('dark', groups)).toEqual([
    ['Projects', 'Dark matter'],
    ['Settings', 'Appearance'],
  ]);
});

it('takes what a row is also called for its name, once it is typed in full', () => {
  const chats = group('Chats', ['Bottom margin']);
  const bot = group('Bot', ['Pip']);
  for (const row of bot.rows) row.alias = 'bot';
  expect(found('bot', [bot, chats])[0]).toEqual(['Bot', 'Pip']);
  expect(found('bott', [bot, chats])).toEqual([['Chats', 'Bottom margin']]);
});

it('finds other words by two letters only where a word starts', () => {
  const groups = [group('Settings', ['Usage'], 'limits plan cost')];
  expect(found('pl', groups)).toEqual([['Settings', 'Usage']]);
  expect(found('st', groups)).toEqual([]);
  expect(found('cost', groups)).toEqual([['Settings', 'Usage']]);
});

it('shows five rows of a group at most, and nothing for words that match nothing', () => {
  const many = Array.from({ length: 9 }, (_, i) => `Note ${i}`);
  expect(found('note', [group('Chats', many)])).toEqual([['Chats', ...many.slice(0, 5)]]);
  expect(found('zebra')).toEqual([]);
});
