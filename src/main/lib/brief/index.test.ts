import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BRIEF_UNDO_MS } from '../../../shared/types/brief';
import * as briefWindow from '../../windows/brief';
import * as oneShot from '../claude/one-shot';
import * as database from '../db';
import { chats, claudeCodeCredentials, subChatMessages, subChats } from '../db/schema';
import { freshDb, type TestDb } from '../db/test-utils/fresh-db';
import * as limitWaits from '../limit-waits';
import * as mobileChat from '../mobile/domain/chat';
import { MobileApiError } from '../mobile/domain/errors';
import { createBriefService, saveBriefSettings } from '.';
import * as looseEnds from './loose-ends/scan';
import { readPoints, startReadPoints } from './read-points';
import * as routing from './route';
import { saveClosedAt, saveLeftOut, savePlainWords } from './store';

const isVisible = vi.fn(() => false);
const notify = vi.fn<(title: string, body: string) => void>();
const service = createBriefService({
  isVisible,
  changed: vi.fn(),
  notify,
  // A system that cannot say how long it has been idle.
  power: { idleSeconds: () => 0, state: () => 'unknown' },
});
const { answerRow, dismissRow, listAnswers, readBrief, readNeeds, routeAnswer } = service;

let db: TestDb;

function seedAsk(id: string, text: string, updatedAt = new Date()) {
  db.insert(chats)
    .values({ id, name: `Chat ${id}`, accountId: 'login' })
    .run();
  db.insert(subChats)
    .values({ id: `${id}-1`, chatId: id, updatedAt })
    .run();
  const message = JSON.stringify({ id: 'm', role: 'assistant', parts: [{ type: 'text', text }] });
  db.insert(subChatMessages)
    .values({ subChatId: `${id}-1`, seq: 0, message })
    .run();
}

beforeEach(() => {
  db = freshDb();
  vi.spyOn(database, 'getDatabase').mockReturnValue(db);
  startReadPoints([]);
  vi.spyOn(limitWaits, 'listLimitWaits').mockReturnValue([]);
  db.insert(claudeCodeCredentials).values({ id: 'login', type: 'claude-code' }).run();
  savePlainWords(false);
  seedAsk('a', 'Should I merge it?');
  seedAsk('b', 'Should I delete it?');
  isVisible.mockReset().mockReturnValue(false);
  notify.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function answerAndWait(rowKey: string) {
  const row = (await readBrief(false)).needs.find(({ key }) => key === rowKey);
  vi.useFakeTimers();
  await answerRow({ rowKey, reply: row?.reply ?? null, text: 'Yes' });
  await vi.advanceTimersByTimeAsync(BRIEF_UNDO_MS);
}

it('lists what waits without starting a model, which opening the brief does', async () => {
  savePlainWords(true);
  const ask = vi.spyOn(oneShot, 'askClaudeOnce').mockResolvedValue(null);
  expect((await readNeeds()).map(({ chat }) => chat).sort()).toEqual(['Chat a', 'Chat b']);
  expect(ask).not.toHaveBeenCalled();
  await readBrief(false);
  await vi.waitFor(() => expect(ask).toHaveBeenCalled());
});

it('sends an answer to the chat whose row was answered, and to no other', async () => {
  const send = vi.spyOn(mobileChat, 'sendMobileMessage').mockResolvedValue({ ok: true });
  await answerAndWait('ask:b-1');

  // What was answered was read, so a catch-up does not tell it again.
  expect(Object.keys(readPoints())).toEqual(['b-1']);
  expect(send).toHaveBeenCalledOnce();
  expect(send.mock.calls[0]?.[0]).toMatchObject({ chatId: 'b', subChatId: 'b-1', text: 'Yes' });
  expect(notify).not.toHaveBeenCalled();
});

it('sends an answer given under a link to a chat the brief never listed', async () => {
  const send = vi.spyOn(mobileChat, 'sendMobileMessage').mockResolvedValue({ ok: true });
  const fresh = createBriefService({
    isVisible,
    changed: vi.fn(),
    notify,
    power: { idleSeconds: () => 0, state: () => 'unknown' },
  });
  const [peek] = await fresh.peekChats(['b-1', 'gone']);
  vi.useFakeTimers();
  await fresh.answerRow({ rowKey: 'ask:b-1', reply: peek?.row?.reply ?? null, text: 'Yes' });
  await vi.advanceTimersByTimeAsync(BRIEF_UNDO_MS);
  expect(send.mock.calls[0]?.[0]).toMatchObject({ chatId: 'b', subChatId: 'b-1', text: 'Yes' });
});

it('says an answer was not sent only while the panel is hidden', async () => {
  const busy = new MobileApiError(409, 'This chat is already running.');
  vi.spyOn(mobileChat, 'sendMobileMessage').mockRejectedValue(busy);
  isVisible.mockReturnValue(true);
  await answerAndWait('ask:a-1');
  expect(listAnswers().at(-1)).toMatchObject({ rowKey: 'ask:a-1', state: 'refused' });
  expect(notify).not.toHaveBeenCalled();

  vi.useRealTimers();
  isVisible.mockReturnValue(false);
  await answerAndWait('ask:a-1');
  expect(notify.mock.calls).toEqual([
    ['Not sent to Chat a', 'This chat is already running.', 'failed'],
  ]);
});

it('sends a sorted message by itself only while the panel is open to show it', async () => {
  await readBrief(false);
  const answers = [{ rowKey: 'ask:b-1', text: 'yes' }];
  const ask = vi
    .spyOn(routing, 'askForRoute')
    .mockResolvedValue({ answers, unmatched: '', sure: true });
  isVisible.mockReturnValue(true);
  const input = { text: 'yes to b', openKey: 'ask:a-1', rowKeys: ['ask:a-1', 'ask:b-1', 'gone'] };

  expect(await routeAnswer(input)).toEqual({ answers, unmatched: '', sure: true });
  expect(ask.mock.calls[0]?.[2].map(({ chat }) => chat)).toEqual(['Chat a', 'Chat b']);
  isVisible.mockReturnValue(false);
  expect(await routeAnswer(input)).toMatchObject({ sure: false });
});

it('hides a question that is not needed, and leaves the others', async () => {
  const [row] = (await readBrief(false)).needs.filter(({ chatId }) => chatId === 'a');
  dismissRow({ rowKey: 'ask:a-1', reply: row?.reply ?? null });
  expect((await readBrief(false)).needs.map(({ chatId }) => chatId)).toEqual(['b']);
});

it('lists unfinished work in place of Finished, sends its request, and hides it when not needed', async () => {
  // The last scan is an hour old by now, so the next read starts another.
  vi.setSystemTime(Date.now() + 2 * 3_600_000);
  const twoDaysAgo = new Date(Date.now() - 2 * 86_400_000);
  seedAsk('left', 'Built it.', twoDaysAgo);
  saveClosedAt(twoDaysAgo.getTime() - 60_000);
  const key = 'unfinished:/left';
  const title = () => '2 changed files, untouched for 2 days';
  const end = { key, chatId: 'left', state: 's', since: 0, title, toChat: 'Work is left.' };
  vi.spyOn(looseEnds, 'scanLooseEnds').mockResolvedValue([end]);
  const send = vi.spyOn(mobileChat, 'sendMobileMessage').mockResolvedValue({ ok: true });

  expect((await readBrief(false)).finished).toMatchObject([{ title: 'Chat left' }]);
  const { finished, unfinished } = await readBrief(false);
  expect(finished).toEqual([]);
  const [row] = unfinished;
  const answer = { rowKey: key, reply: row?.reply ?? null, text: row?.options[0] ?? '' };
  vi.useFakeTimers();
  await answerRow(answer);
  await vi.advanceTimersByTimeAsync(BRIEF_UNDO_MS);
  expect(send.mock.calls[0]?.[0]).toMatchObject({ subChatId: 'left-1', text: answer.text });

  dismissRow(answer);
  expect((await readBrief(false)).unfinished).toEqual([]);
});

it('leaves a chat that carries on after its limit out of unfinished work', async () => {
  vi.setSystemTime(Date.now() + 4 * 3_600_000);
  seedAsk(
    'limited',
    "You've hit your limit · resets Saturday",
    new Date(Date.now() - 2 * 86_400_000),
  );
  const title = () => '2 changed files, untouched for 2 days';
  const end = { key: 'unfinished:/limited', chatId: 'limited', state: 's', since: 0, title };
  const scan = vi
    .spyOn(looseEnds, 'scanLooseEnds')
    .mockResolvedValue([{ ...end, toChat: 'Work is left.' }]);
  await readBrief(false);
  await vi.waitFor(async () => expect((await readBrief(false)).unfinished).toHaveLength(1));
  expect(scan).toHaveBeenCalledOnce();

  const resumeAt = Date.now() + 86_400_000;
  vi.mocked(limitWaits.listLimitWaits).mockReturnValue([
    {
      chatId: 'limited',
      subChatId: 'limited-1',
      provider: 'claude-code',
      state: 'waiting',
      kind: 'continue',
      restart: null,
      resetsAt: resumeAt,
      resumeAt,
      keepsAwake: false,
    },
  ]);
  expect((await readBrief(false)).unfinished).toEqual([]);
});

it('tells each finished chat once: in the recap or under Finished, and never one left out', async () => {
  seedAsk('told', 'Fixed the login.');
  seedAsk('secret', 'Fixed the payroll.');
  saveLeftOut('secret', true);
  // Same-named chats fold into one quiet line, which must not count one left out either.
  db.update(chats).set({ name: 'Chat told' }).where(eq(chats.id, 'secret')).run();
  expect(await readBrief(false)).toMatchObject({ finished: [{ title: 'Chat told' }], quiet: [] });

  // Open on screen, but nobody has looked yet.
  isVisible.mockReturnValue(true);
  const recap = await service.catchUp();
  const brief = await readBrief(false);
  expect(brief.recap?.lines).toMatchObject([{ chat: 'Chat told', text: 'Fixed the login.' }]);
  expect(brief.finished).toEqual([]);
  expect(readPoints()).toEqual({});
  service.noteRecapSeen(recap?.id ?? '');
  expect(Object.keys(readPoints())).toEqual(['told-1']);
});

it('still tells the chat left in front when the first thing done on return is to move over it', async () => {
  service.noteSeenHere('front-1', 'not here yet');
  seedAsk('front', 'Fixed the login.', new Date(Date.now() + 60_000));
  vi.setSystemTime(Date.now() + 45 * 60_000);
  service.noteSeenHere('front-1', 'm');

  await vi.waitFor(() => expect(notify).toHaveBeenCalledOnce());
  expect(notify).toHaveBeenCalledWith('While you were away', '1 chat finished. 2 need you.');
  expect((await readBrief(false)).recap?.lines).toMatchObject([{ chat: 'Chat front' }]);
});

it('saves each shortcut under its own name, and only what was changed', () => {
  const off = { shortcut: null, taken: false };
  vi.spyOn(briefWindow, 'getBriefShortcut').mockReturnValue(off);
  const save = vi.spyOn(briefWindow, 'saveBriefShortcut').mockReturnValue(off);
  saveBriefSettings({ talkShortcut: 'Alt+T' });
  saveBriefSettings({ lookShortcut: 'Alt+L', shortcut: null });
  expect(save.mock.calls).toEqual([
    ['talk', 'Alt+T'],
    ['open', null],
    ['look', 'Alt+L'],
  ]);
  expect(saveBriefSettings({ plainWords: true }).plainWords).toBe(true);
});
