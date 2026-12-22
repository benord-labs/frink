import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BRIEF_UNDO_MS, type LookTo } from '../../../../shared/types/brief';
import type { EncodableImage } from '../../chat-artifacts/encode';
import * as pastedFiles from '../../claude/pasted-files';
import * as database from '../../db';
import { chats, claudeCodeCredentials, projects, subChats } from '../../db/schema';
import { freshDb, type TestDb } from '../../db/test-utils/fresh-db';
import * as mobileChat from '../../mobile/domain/chat';
import { MobileApiError } from '../../mobile/domain/errors';
import { createLook } from '.';
import { cropPicture, dropPictures, isLooking, readPictures, showPicture } from './pictures';

const crop = vi.fn((_part: { x: number; y: number; width: number; height: number }) =>
  image('part'),
);

/** An image whose bytes start as a real JPEG does and end with its name. */
function image(name: string): EncodableImage {
  const self: EncodableImage = {
    getSize: () => ({ width: 1000, height: 500 }),
    resize: () => self,
    crop,
    toJPEG: () => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(name)]),
    toPNG: () => Buffer.from(name),
  };
  return self;
}

let db: TestDb;
/** Where a sent picture would be written. */
let folder: string;
const notSent = vi.fn();
const create = () => createLook({ changed: () => undefined, notSent });
/** A tab's id in the form its folder needs. */
const tabOf = (chatId: string) => chatId.padEnd(16, 'x');
const toChat = (chatId: string) => ({ chatId, subChatId: tabOf(chatId) });
const TO_LOGIN = toChat('login');
const fakeTimeouts = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
const busy = new MobileApiError(409, 'This chat is already running.');

function seedChat(id: string, name: string, minutesAgo: number) {
  const updatedAt = new Date(Date.now() - minutesAgo * 60_000);
  db.insert(chats).values({ id, name, projectId: 'app', accountId: 'claude' }).run();
  db.insert(subChats)
    .values({ id: tabOf(id), chatId: id, updatedAt })
    .run();
}

/** Takes a picture and sends it, with time still to undo. */
async function send(look: ReturnType<typeof create>, to: LookTo) {
  if (!isLooking()) showPicture(image('shot'), null);
  const id = readPictures().picture?.id ?? '';
  return look.send({ id, text: 'Why is this failing?', to });
}

beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'frink-look-'));
  vi.spyOn(pastedFiles, 'pastedDirFor').mockResolvedValue(folder);
  db = freshDb();
  vi.spyOn(database, 'getDatabase').mockReturnValue(db);
  db.insert(claudeCodeCredentials)
    .values({ id: 'claude', type: 'claude-code', isDefault: true })
    .run();
  db.insert(projects).values({ id: 'app', name: 'App', path: '/app' }).run();
  seedChat('login', 'Login', 5);
  seedChat('search', 'Search', 60);
  notSent.mockReset();
});

afterEach(() => {
  dropPictures();
  vi.useRealTimers();
  vi.restoreAllMocks();
  rmSync(folder, { recursive: true, force: true });
});

it('offers the chosen chat first, then recent chats, then a new one, but no scheduled run', async () => {
  seedChat('nightly', 'Nightly 2026-12-20T03:00:00.000Z', 1);
  const names = async (picked: string | null) => {
    dropPictures();
    showPicture(image('shot'), picked);
    return (await create().read()).picture?.targets.map(({ name }) => name);
  };
  expect(await names(null)).toEqual(['Login · App', 'Search · App', 'New chat in App']);
  expect(await names(tabOf('search'))).toEqual(['Search · App', 'Login · App', 'New chat in App']);
});

it('sends the picture with the words after the undo time, and writes no file before it', async () => {
  const deliver = vi.spyOn(mobileChat, 'sendMobileMessage').mockResolvedValue({ ok: true });
  const look = create();
  fakeTimeouts();
  expect(await send(look, TO_LOGIN)).toMatchObject({ state: 'held', chat: 'Login' });
  // Closing the panel now must not stop it.
  dropPictures();
  vi.advanceTimersByTime(BRIEF_UNDO_MS - 1);
  expect(readdirSync(folder)).toEqual([]);
  expect((await look.read()).picture).toBeNull();
  vi.advanceTimersByTime(1);
  vi.useRealTimers();
  await vi.waitFor(() => expect(deliver).toHaveBeenCalledOnce());
  expect(deliver.mock.calls[0]?.[0]).toMatchObject({
    ...TO_LOGIN,
    text: 'Why is this failing?',
    attachments: [expect.any(String)],
  });
});

it('comes back with Undo, under a newer picture', async () => {
  const look = create();
  const sent = await send(look, TO_LOGIN);
  showPicture(image('newer'), null);
  const newer = readPictures().picture?.id ?? '';
  expect(look.undo(sent?.id ?? '')).toMatchObject({ state: 'undone' });
  expect(readPictures().picture?.id).toBe(newer);
  await look.send({ id: newer, text: 'And this?', to: toChat('search') });
  expect(readPictures().picture?.id).toBe(sent?.rowKey);
});

it('stays, with the reason, when the chat is busy or has no login', async () => {
  const look = create();
  const activity = vi.spyOn(mobileChat, 'subChatActivity').mockReturnValue('running');
  await send(look, TO_LOGIN);
  expect((await look.read()).picture?.reason).toMatch(/still working/);

  activity.mockReturnValue('idle');
  db.delete(claudeCodeCredentials).run();
  await send(look, TO_LOGIN);
  expect((await look.read()).picture?.reason).toMatch(/login was removed/);
  await send(look, { projectId: 'app' });
  expect((await look.read()).picture?.reason).toMatch(/Connect an AI account/);
});

it('makes a new chat only when it sends, and uses it again after a refusal', async () => {
  const chat = toChat('new');
  const make = vi.spyOn(mobileChat, 'createMobileChat').mockResolvedValue(chat);
  const deliver = vi.spyOn(mobileChat, 'sendMobileMessage').mockRejectedValueOnce(busy);
  seedChat('new', '', 0);
  const look = create();
  fakeTimeouts();
  await send(look, { projectId: 'app' });
  expect(make).not.toHaveBeenCalled();
  vi.advanceTimersByTime(BRIEF_UNDO_MS);
  vi.useRealTimers();
  await vi.waitFor(() => expect(notSent).toHaveBeenCalledWith('New chat in App', busy.message));
  expect((await look.read()).picture?.reason).toBe(busy.message);
  expect(readdirSync(folder)).toEqual([]);

  deliver.mockResolvedValue({ ok: true });
  fakeTimeouts();
  await send(look, { projectId: 'app' });
  vi.advanceTimersByTime(BRIEF_UNDO_MS);
  vi.useRealTimers();
  await vi.waitFor(() => expect(deliver).toHaveBeenCalledTimes(2));
  expect(deliver.mock.calls[1]?.[0]).toMatchObject(chat);
  expect(make).toHaveBeenCalledExactlyOnceWith({ type: 'createChat', projectId: 'app' });
});

it('cuts a part out of the full-size picture, and keeps its place when taken again', () => {
  showPicture(image('shot'), 'search-1');
  const id = readPictures().picture?.id ?? '';
  cropPicture(id, { x: 0.5, y: 0.2, width: 0.5, height: 0.9 }, () => image('whole'));
  expect(crop).toHaveBeenCalledWith({ x: 500, y: 100, width: 500, height: 400 });
  expect(readPictures().picture?.jpeg.toString('latin1')).toContain('part');

  showPicture(image('again'), null);
  expect(readPictures().picture).toMatchObject({ id, picked: 'search-1' });
});
