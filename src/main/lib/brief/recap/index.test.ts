import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { RecapLine } from '../../../../shared/types/brief/recap';
import * as database from '../../db';
import { chats, claudeCodeCredentials, subChatMessages, subChats } from '../../db/schema';
import { freshDb, type TestDb } from '../../db/test-utils/fresh-db';
import * as limitWaits from '../../limit-waits';
import * as sentry from '../../sentry';
import { gatherBrief } from '../gather';
import { saveCatchUp, saveLeftOut } from '../store';
import { createRecaps } from '.';
import { noteSeen, readPoints, startReadPoints } from '../read-points';
import type { RecapChat } from './write';

const HOUR = 3_600_000;

let db: TestDb;
let now: number;
let isVisible: boolean;
const changed = vi.fn();
const notify = vi.fn<(title: string, body: string) => void>();
const gather = vi.fn(() => gatherBrief(false));
const write = vi.fn<(chats: RecapChat[]) => Promise<Map<string, RecapLine[]>>>();

const start = () =>
  createRecaps({
    gather,
    isVisible: () => isVisible,
    changed,
    notify,
    write,
    now: () => now,
  });

type Said = { seq?: number; role?: string; metadata?: { resultSubtype: string }; at?: number };

/** Saves a tab's message as its turn's end does, in place of any earlier one at `seq`. */
function finish(id: string, text: string, said: Said = {}) {
  const { seq = 0, role = 'assistant', metadata, at = now } = said;
  const updatedAt = new Date(at);
  db.insert(chats)
    .values({ id, name: `Chat ${id}`, accountId: 'login' })
    .onConflictDoNothing()
    .run();
  db.insert(subChats)
    .values({ id: `${id}-1`, chatId: id, updatedAt })
    .onConflictDoUpdate({ target: subChats.id, set: { updatedAt } })
    .run();
  const parts = [{ type: 'text', text }];
  const message = JSON.stringify({ id: `${id}-m${seq}`, role, parts, metadata });
  db.insert(subChatMessages)
    .values({ subChatId: `${id}-1`, seq, message })
    .onConflictDoUpdate({
      target: [subChatMessages.subChatId, subChatMessages.seq],
      set: { message },
    })
    .run();
}

/** The person sees the recap on show. */
const seeIt = (recaps: ReturnType<typeof start>) => recaps.noteSeen(recaps.read()?.id ?? '');

/** The chats of a recap with their words. */
const told = (recap: { lines: RecapLine[] } | null) =>
  recap?.lines.map(({ chat, text }) => `${chat}: ${text}`).sort();

beforeEach(() => {
  db = freshDb();
  vi.spyOn(database, 'getDatabase').mockReturnValue(db);
  startReadPoints([]);
  vi.spyOn(limitWaits, 'listLimitWaits').mockReturnValue([]);
  db.insert(claudeCodeCredentials).values({ id: 'login', type: 'claude-code' }).run();
  now = Date.now();
  isVisible = false;
  notify.mockReset();
  changed.mockReset();
  gather.mockClear();
  write.mockReset().mockResolvedValue(new Map());
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('tells every unread chat in its own words when nothing better was written', async () => {
  finish('a', 'Fixed the login.');
  finish('b', 'Built the page.');
  finish('read', 'Seen already.');
  noteSeen('read-1');
  finish('secret', 'Payroll is fixed.');
  saveLeftOut('secret', true);
  write.mockImplementation(async ([first]) => {
    const { chatId, subChatId, messageId } = first;
    const target = { chatId, subChatId, messageId };
    return new Map([
      [subChatId, [{ key: 'k', kind: 'done', text: 'Written.', chat: 'W', target }]],
    ]);
  });

  const recap = await start().catchUp();

  expect(recap?.lines).toHaveLength(2);
  expect(told(recap)).toContain('W: Written.');
  expect(write.mock.calls[0][0].map(({ chatId }) => chatId).sort()).toEqual(['a', 'b']);
});

it('makes one recap for two requests, showing the chats’ own words until it is written', async () => {
  finish('a', 'Fixed the login.');
  let done = (_lines: Map<string, RecapLine[]>) => {};
  write.mockReturnValue(new Promise((resolve) => (done = resolve)));
  const recaps = start();
  const both = [recaps.catchUp(), recaps.catchUp()];
  await vi.waitFor(() => expect(write).toHaveBeenCalled());

  expect(recaps.read()).toMatchObject({ writing: true });
  expect(told(recaps.read())).toEqual(['Chat a: Fixed the login.']);
  done(new Map());
  const [first, second] = await Promise.all(both);
  expect(first).toEqual(second);
  expect(first).toMatchObject({ writing: false });
  expect(write).toHaveBeenCalledOnce();
});

it('counts chats as read only once the finished recap was seen, up to where it goes', async () => {
  finish('a', 'Fixed the login.');
  // Quit part way: a new start knows nothing of it, and the chat is still unread.
  write.mockReturnValueOnce(new Promise(() => {}));
  const quit = start();
  void quit.catchUp();
  await vi.waitFor(() => expect(write).toHaveBeenCalled());
  quit.noteSeen(quit.read()?.id ?? '');
  expect(readPoints()).toEqual({});

  const recaps = start();
  await recaps.catchUp();
  expect(readPoints()).toEqual({});
  finish('a', 'And the sign-up.', { seq: 1 });
  seeIt(recaps);
  expect(readPoints()).toMatchObject({ 'a-1': { messageId: 'a-m0' } });
  expect(told(await recaps.catchUp())).toEqual(['Chat a: And the sign-up.']);
});

it('can be reported as seen again when the chats could not be marked as read', async () => {
  finish('a', 'Fixed the login.');
  const recaps = start();
  await recaps.catchUp();
  db.run(sql`CREATE TRIGGER full BEFORE INSERT ON app_preferences WHEN NEW.key = 'brief.readPoints'
    BEGIN SELECT RAISE(ABORT, 'disk full'); END`);
  expect(() => seeIt(recaps)).toThrow();
  db.run(sql`DROP TRIGGER full`);
  seeIt(recaps);
  expect(readPoints()).toMatchObject({ 'a-1': { messageId: 'a-m0' } });
});

it('leaves half an hour after it was seen, and comes back when asked again', async () => {
  finish('a', 'Fixed the login.');
  const recaps = start();
  await recaps.catchUp();
  now += 5 * HOUR;
  expect(recaps.read()).not.toBeNull();
  seeIt(recaps);
  now += HOUR / 2;
  expect(recaps.read()).toBeNull();

  expect(told(await recaps.catchUp())).toEqual(['Chat a: Fixed the login.']);
  now += 24 * HOUR;
  seeIt(recaps);
  now += HOUR;
  expect(await recaps.catchUp()).toBeNull();
});

it('takes a recap that could not be finished off the screen', async () => {
  finish('a', 'Fixed the login.');
  write.mockRejectedValueOnce(new Error('database is locked'));
  const recaps = start();
  const onScreen: (boolean | undefined)[] = [];
  changed.mockImplementation(() => onScreen.push(recaps.read()?.writing));
  await expect(recaps.catchUp()).rejects.toThrow('database is locked');
  expect(onScreen).toEqual([true, undefined]);
});

it('drops a chat that is archived or left out from the recap on show, and keeps it unread', async () => {
  for (const id of ['a', 'b', 'c']) finish(id, 'Done.');
  const recaps = start();
  await recaps.catchUp();
  saveLeftOut('b', true);
  db.update(chats).set({ archivedAt: new Date() }).where(eq(chats.id, 'c')).run();
  expect(told(recaps.read())).toEqual(['Chat a: Done.']);

  seeIt(recaps);
  saveLeftOut('b', false);
  db.update(chats).set({ archivedAt: null }).run();
  expect(told(await recaps.catchUp())).toEqual(['Chat b: Done.', 'Chat c: Done.']);
});

it('sends a Claude chat whose login was deleted nowhere, and still tells it', async () => {
  finish('a', 'Fixed the login.');
  finish('other', 'Built the page.');
  db.update(chats).set({ provider: 'codex' }).where(eq(chats.id, 'other')).run();
  db.delete(claudeCodeCredentials).run();

  const recap = await start().catchUp();

  expect(write.mock.calls[0][0].map(({ chatId }) => chatId)).toEqual(['other']);
  expect(told(recap)).toEqual(['Chat a: Fixed the login.', 'Chat other: Built the page.']);
});

it('says on return what finished and what needs the person', async () => {
  finish('a', 'Fixed the login.');
  finish('b', 'Built the page.');
  finish('ask', 'Should I merge it?');
  start().onReturn(now - HOUR);
  await vi.waitFor(() =>
    expect(notify.mock.calls).toEqual([['While you were away', '2 chats finished. 1 needs you.']]),
  );
});

it('goes by what was read before the return, not by what the first click marks read', async () => {
  finish('a', 'Fixed the login.');
  const recaps = start();
  recaps.onReturn(now - HOUR);
  noteSeen('a-1');
  await vi.waitFor(() => expect(told(recaps.read())).toEqual(['Chat a: Fixed the login.']));
});

it('stays silent on return with nothing new, or with the brief open', async () => {
  const recaps = start();
  recaps.onReturn(now - HOUR);
  expect(await recaps.catchUp()).toBeNull();

  finish('a', 'Fixed the login.');
  isVisible = true;
  recaps.onReturn(now - HOUR);
  await vi.waitFor(() => expect(recaps.read()).toMatchObject({ writing: false }));
  expect(notify).not.toHaveBeenCalled();
});

it('does nothing on return when it is turned off', async () => {
  finish('a', 'Fixed the login.');
  saveCatchUp(false);
  start().onReturn(now - HOUR);
  expect(gather).not.toHaveBeenCalled();
});

it('reports a return it could not tell the person about', async () => {
  const report = vi.spyOn(sentry, 'captureContained').mockImplementation(() => {});
  const failure = new Error('database is locked');
  gather.mockRejectedValueOnce(failure);
  start().onReturn(now - HOUR);
  await vi.waitFor(() => expect(report).toHaveBeenCalledWith(failure, { surface: 'brief-recap' }));
});

it('looks for older unread chats when asked during a return that found no news', async () => {
  finish('a', 'Fixed the login.', { at: now - 2 * HOUR });
  const recaps = start();
  recaps.onReturn(now - HOUR);
  expect(told(await recaps.catchUp())).toEqual(['Chat a: Fixed the login.']);
});

it('makes nothing new on a return when nothing finished while the person was away', async () => {
  finish('old', 'Fixed the login.');
  const recaps = start();
  recaps.onReturn(now - HOUR);
  await vi.waitFor(() => expect(recaps.read()).toMatchObject({ writing: false }));
  expect(notify).toHaveBeenCalledOnce();

  now += 2 * HOUR;
  recaps.onReturn(now - HOUR);
  await gather.mock.results.at(-1)?.value;
  await vi.waitFor(() => expect(recaps.read()).toMatchObject({ writing: false }));
  expect(notify).toHaveBeenCalledOnce();
  expect(write).toHaveBeenCalledOnce();

  // Only what is new is news, and the older chat still waiting to be read is told beside it.
  vi.setSystemTime(now);
  finish('new', 'Built the page.');
  recaps.onReturn(now - HOUR);
  await vi.waitFor(() => expect(write).toHaveBeenCalledTimes(2));
  expect(notify).toHaveBeenLastCalledWith('While you were away', '1 chat finished.');
  await vi.waitFor(() => expect(recaps.read()).toMatchObject({ awayFrom: null }));
  expect(told(recaps.read())).toEqual(['Chat new: Built the page.', 'Chat old: Fixed the login.']);
});

it('tells a chat that stopped before it answered, which is not listed as finished', async () => {
  finish('a', 'Fixed the login.');
  finish('a', 'Now the sign-up page.', { seq: 1, role: 'user' });
  const [line] = (await start().catchUp())?.lines ?? [];
  expect(line).toMatchObject({ kind: 'problem', text: 'Stopped before it answered.' });
  expect(line.target).toEqual({ chatId: 'a', subChatId: 'a-1' });
  expect(write.mock.calls[0][0][0].replies.map(({ text }) => text)).toEqual([
    'Fixed the login.',
    'Stopped before it answered.',
  ]);
  expect((await gatherBrief(false)).brief.finished).toEqual([]);
});

it('tells a turn that failed after its words were read', async () => {
  finish('a', 'Running the tests now.');
  noteSeen('a-1');
  finish('a', 'Running the tests now.', { metadata: { resultSubtype: 'error' } });
  const recaps = start();
  expect((await recaps.catchUp())?.lines).toMatchObject([
    { kind: 'problem', text: 'Stopped before it finished.' },
  ]);
  seeIt(recaps);
  now += HOUR;
  await recaps.catchUp();
  expect(write).toHaveBeenCalledOnce();
});

it('does not tell a chat again once shown, after it was rolled back past what was read', async () => {
  for (const seq of [0, 1, 2]) finish('a', `Reply ${seq}.`, { seq });
  noteSeen('a-1');
  db.delete(subChatMessages).run();
  finish('a', 'Took another way.');
  const recaps = start();
  expect(told(await recaps.catchUp())).toEqual(['Chat a: Took another way.']);
  seeIt(recaps);
  await recaps.catchUp();
  expect(write).toHaveBeenCalledOnce();
});
