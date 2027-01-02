import { describe, expect, it } from 'vitest';
import type { MobileChatSummary } from '@frink/shared/types/remote/mobile';
import { chatSections, listSections, recentSections, shownAtFirst } from './chat-sections';

const chat = (id: string, projectId: string | null, projectName = 'frink'): MobileChatSummary => ({
  id,
  name: id,
  projectId,
  projectName,
  activity: 'idle',
  kind: 'chat',
  lastActiveAt: new Date().toISOString(),
});

describe('recentSections', () => {
  it('groups by local calendar day and orders actual activity across projects', () => {
    const now = new Date(2026, 9, 5, 0, 15);
    const recent = {
      ...chat('recent', 'p1'),
      lastActiveAt: new Date(2026, 9, 5, 0, 10).toISOString(),
    };
    const yesterday = {
      ...chat('yesterday', 'p2'),
      lastActiveAt: new Date(2026, 9, 4, 23, 59).toISOString(),
    };
    const older = { ...chat('older', 'p1'), lastActiveAt: new Date(2026, 9, 4, 9).toISOString() };
    const source = [older, recent, yesterday];
    const sections = recentSections(source, now);
    expect(sections.map(({ title, data }) => [title, data.map(({ id }) => id)])).toEqual([
      ['Today', ['recent']],
      ['Yesterday', ['yesterday', 'older']],
    ]);
    expect(source.map(({ id }) => id)).toEqual(['older', 'recent', 'yesterday']);
  });

  it('keeps older calendar dates separate and includes the year for older years', () => {
    const now = new Date(2026, 0, 2, 12);
    const old = { ...chat('old', null), lastActiveAt: new Date(2025, 11, 30, 12).toISOString() };
    const sections = recentSections([old], now);
    expect(sections[0].title).toBe(
      new Date(old.lastActiveAt).toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      }),
    );
    expect(sections[0].data).toEqual([old]);
    expect(recentSections([], now)).toEqual([]);
  });
});

describe('chatSections', () => {
  it('sorts projects by name and keeps the chats in each newest first', () => {
    const sections = chatSections([
      chat('b', 'p1'),
      chat('a', 'p2', 'Billing'),
      chat('c', 'p2', 'Billing'),
    ]);
    expect(sections.map((section) => [section.title, section.data.map((row) => row.id)])).toEqual([
      ['Billing', ['a', 'c']],
      ['frink', ['b']],
    ]);
  });

  it('keeps distinct project ids separate even when names match', () => {
    const sections = chatSections([
      { ...chat('c', null), projectName: null },
      chat('a', 'p1'),
      chat('b', 'p2'),
    ]);
    expect(sections.map((section) => section.projectId)).toEqual(['p1', 'p2', null]);
    expect(new Set(sections.map((section) => section.key)).size).toBe(3);
    expect(sections[2].title).toBe('General Chats');
  });

  it('lists a project without chats, once, and puts the chats without a project last', () => {
    const sections = chatSections(
      [{ ...chat('c', null), projectName: null }, chat('a', 'p1', 'Zebra')],
      [
        { id: 'p1', name: 'Zebra' },
        { id: 'p3', name: 'apples' },
      ],
    );
    expect(sections.map((section) => [section.title, section.data.length])).toEqual([
      ['apples', 0],
      ['Zebra', 1],
      ['General Chats', 1],
    ]);
  });

  it('returns no sections for no chats', () => {
    expect(chatSections([])).toEqual([]);
  });
});

describe('listSections', () => {
  const projects = [
    { id: 'p1', name: 'Stockroom' },
    { id: 'p2', name: 'Site' },
  ];
  const view = { byProject: true, botChatId: 'bot', projects, search: '', waits: () => 0 };
  const outline = (...args: Parameters<typeof listSections>) =>
    listSections(...args).map(({ title, data }) => [title, data.map(({ id }) => id)]);

  it('leaves the bot’s chat to its own row, in both views', () => {
    const chats = [chat('bot', null, ''), chat('a', 'p1', 'Stockroom')];
    expect(outline(chats, view)).toEqual([
      ['Site', []],
      ['Stockroom', ['a']],
    ]);
    expect(outline(chats, { ...view, byProject: false })).toEqual([['Today', ['a']]]);
  });

  it('narrows the projects to a search, and keeps one whose chat was found', () => {
    const found = [chat('stock list', 'p2', 'Site')];
    expect(outline(found, { ...view, search: ' STOCK ' })).toEqual([
      ['Site', ['stock list']],
      ['Stockroom', []],
    ]);
  });

  it('calls no project empty before the chats are there', () => {
    expect(listSections(undefined, view)).toEqual([]);
  });
});

describe('what waits for the person', () => {
  const view = { byProject: false, botChatId: null, projects: [], search: '' };

  it('comes first and only once, with what stopped halfway on top', () => {
    const chats = [chat('a', 'p1'), chat('b', 'p1'), chat('c', 'p1'), chat('d', 'p1')];
    const ranks = new Map([
      ['b', 1],
      ['d', 2],
    ]);
    const sections = listSections(chats, { ...view, waits: ({ id }) => ranks.get(id) ?? 0 });
    expect(sections.map(({ title, data }) => [title, data.map(({ id }) => id)])).toEqual([
      ['Waiting for you', ['d', 'b']],
      ['Today', ['a', 'c']],
    ]);
  });

  it('shows five of many, and never hides just one', () => {
    expect([3, 6, 7, 40].map(shownAtFirst)).toEqual([3, 6, 5, 5]);
  });
});
