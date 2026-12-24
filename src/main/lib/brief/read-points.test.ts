import { and, eq, gte } from 'drizzle-orm';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as database from '../db';
import * as preferences from '../db/repos/composer-settings';
import { newestReplies } from '../db/repos/sub-chat-messages';
import { chats, subChatMessages, subChats } from '../db/schema';
import { freshDb, type TestDb } from '../db/test-utils/fresh-db';
import * as mobileChat from '../mobile/domain/chat';
import * as sentry from '../sentry';
import { isPast, movePoints, noteSeen, pointOf, readPoints, startReadPoints } from './read-points';

let db: TestDb;

function say(seq: number, text: string, id = `m${seq}`, tab = 'tab', role = 'assistant') {
  const message = JSON.stringify({ id, role, parts: [{ type: 'text', text }] });
  db.insert(subChatMessages)
    .values({ subChatId: tab, seq, message })
    .onConflictDoUpdate({
      target: [subChatMessages.subChatId, subChatMessages.seq],
      set: { message },
    })
    .run();
}

function isUnread(tab = 'tab') {
  const newest = newestReplies(db, [tab]).get(tab);
  return newest !== undefined && isPast(readPoints()[tab], pointOf(tab, newest));
}

beforeEach(() => {
  db = freshDb();
  vi.spyOn(database, 'getDatabase').mockReturnValue(db);
  db.insert(chats).values({ id: 'c' }).run();
  for (const id of ['tab', 'other']) db.insert(subChats).values({ id, chatId: 'c' }).run();
});
afterEach(() => vi.restoreAllMocks());

it('starts with every old chat read, and a later one unread', () => {
  say(0, 'Old news.');
  say(0, 'Seen while Frink was starting.', 'm0', 'other');
  noteSeen('other');
  startReadPoints(['tab', 'other']);
  expect(isUnread()).toBe(false);

  say(2, 'New reply.', 'm2', 'other');
  startReadPoints(['tab', 'other']);
  expect(isUnread('other')).toBe(true);
});

it('reports a read point it could not save, and lets what came before it stand', () => {
  startReadPoints([]);
  say(0, 'Fixed the login.');
  const locked = new Error('database is locked');
  vi.spyOn(preferences, 'setPreference').mockImplementation(() => {
    throw locked;
  });
  const report = vi.spyOn(sentry, 'captureContained').mockImplementation(() => {});

  expect(() => noteSeen('tab')).not.toThrow();
  expect(report).toHaveBeenCalledWith(locked, { surface: 'brief-read-points' });
});

it('follows what is read even when the first save failed, from where Frink started', () => {
  say(0, 'Old news.');
  say(0, 'Old news here too.', 'm0', 'other');
  vi.spyOn(preferences, 'setPreference').mockImplementationOnce(() => {
    throw new Error('database is locked');
  });
  expect(() => startReadPoints(['tab', 'other'])).toThrow('database is locked');
  say(2, 'New reply.');
  say(2, 'New reply here too.', 'm2', 'other');

  noteSeen('tab');
  expect(readPoints()).toMatchObject({ tab: { seq: 2 }, other: { seq: 0 } });
  expect(isUnread()).toBe(false);
  expect(isUnread('other')).toBe(true);
  say(4, 'Another reply.');
  expect(isUnread()).toBe(true);
});

it('counts words added to a read reply as unread', () => {
  startReadPoints([]);
  say(0, 'Started the tests.');
  noteSeen('tab');
  expect(isUnread()).toBe(false);
  say(0, 'Started the tests. They all passed.');
  expect(isUnread()).toBe(true);
});

it('counts a question seen while the chat worked as unread once it stops without an answer', () => {
  startReadPoints([]);
  const activity = vi.spyOn(mobileChat, 'subChatActivity').mockReturnValue('running');
  say(0, 'Build the page.', 'm0', 'tab', 'user');
  noteSeen('tab');
  activity.mockReturnValue('idle');
  expect(isUnread()).toBe(true);
  noteSeen('tab');
  expect(isUnread()).toBe(false);
});

it('moves forward only, and ignores a message that is not stored yet', () => {
  startReadPoints([]);
  say(0, 'First.');
  say(2, 'Second.');
  noteSeen('tab', 'm0');
  expect(isUnread()).toBe(true);
  noteSeen('tab', 'm2');
  const read = readPoints();
  noteSeen('tab', 'm0');
  noteSeen('tab', 'temporary-id');
  expect(readPoints()).toEqual(read);
});

it('keeps a later point in the same reply when an older recap is seen after it', () => {
  startReadPoints([]);
  const older = { messageId: 'm0', seq: 0, chars: 10, failed: false };
  const later = { ...older, chars: 20, failed: true };
  movePoints({ tab: later });
  movePoints({ tab: older });
  expect(readPoints()).toEqual({ tab: later });
});

it('follows a chat that was rolled back', () => {
  startReadPoints([]);
  for (const seq of [0, 2, 4]) say(seq, `Reply ${seq}.`);
  noteSeen('tab');
  db.delete(subChatMessages)
    .where(and(eq(subChatMessages.subChatId, 'tab'), gte(subChatMessages.seq, 2)))
    .run();
  noteSeen('tab');
  expect(isUnread()).toBe(false);
  say(2, 'Took another way.', 'm2-new');
  expect(isUnread()).toBe(true);
});

it('forgets deleted tabs at the next start, and keeps archived ones', () => {
  say(0, 'One.');
  say(0, 'Two.', 'm0', 'other');
  startReadPoints(['tab', 'other']);
  db.delete(subChats).where(eq(subChats.id, 'other')).run();
  db.update(chats).set({ archivedAt: new Date() }).run();
  startReadPoints([]);
  expect(Object.keys(readPoints())).toEqual(['tab']);
});
