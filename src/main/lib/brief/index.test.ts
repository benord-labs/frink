import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BRIEF_UNDO_MS } from '../../../shared/types/brief';
import * as database from '../db';
import { chats, claudeCodeCredentials, subChatMessages, subChats } from '../db/schema';
import { freshDb, type TestDb } from '../db/test-utils/fresh-db';
import * as mobileChat from '../mobile/domain/chat';
import { MobileApiError } from '../mobile/domain/errors';
import { createBriefService } from '.';
import { savePlainWords } from './store';

const isVisible = vi.fn(() => false);
const notify = vi.fn<(title: string, body: string) => void>();
const { answerRow, dismissRow, listAnswers, readBrief } = createBriefService({
  isVisible,
  changed: vi.fn(),
  notify,
});

let db: TestDb;

function seedAsk(id: string, text: string) {
  db.insert(chats)
    .values({ id, name: `Chat ${id}`, accountId: 'login' })
    .run();
  db.insert(subChats)
    .values({ id: `${id}-1`, chatId: id, updatedAt: new Date() })
    .run();
  const message = JSON.stringify({ id: 'm', role: 'assistant', parts: [{ type: 'text', text }] });
  db.insert(subChatMessages)
    .values({ subChatId: `${id}-1`, seq: 0, message })
    .run();
}

beforeEach(() => {
  db = freshDb();
  vi.spyOn(database, 'getDatabase').mockReturnValue(db);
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

it('sends an answer to the chat whose row was answered, and to no other', async () => {
  const send = vi.spyOn(mobileChat, 'sendMobileMessage').mockResolvedValue({ ok: true });
  await answerAndWait('ask:b-1');

  expect(send).toHaveBeenCalledOnce();
  expect(send.mock.calls[0]?.[0]).toMatchObject({ chatId: 'b', subChatId: 'b-1', text: 'Yes' });
  expect(notify).not.toHaveBeenCalled();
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
  expect(notify.mock.calls).toEqual([['Not sent to Chat a', 'This chat is already running.']]);
});

it('hides a question that is not needed, and leaves the others', async () => {
  const [row] = (await readBrief(false)).needs.filter(({ chatId }) => chatId === 'a');
  dismissRow({ rowKey: 'ask:a-1', reply: row?.reply ?? null });
  expect((await readBrief(false)).needs.map(({ chatId }) => chatId)).toEqual(['b']);
});
