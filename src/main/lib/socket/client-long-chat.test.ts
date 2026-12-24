import { beforeEach, expect, it, vi } from 'vitest';
import * as database from '../db';
import * as chatLogins from '../db/repos/project-ai-accounts';
import * as transcripts from '../db/repos/sub-chat-messages';
import { createSubChat, getSubChatById, type Message } from '../db/repos/sub-chats';
import * as schema from '../db/schema';
import { freshDb, type TestDb } from '../db/test-utils/fresh-db';
import * as names from '../trpc/routers/chats/helpers/name-generation-async';
import { onExecuteRequest, sendMessage } from './client';

let db: TestDb;
const text = (id: string, role: Message['role'] = 'user'): Message => ({
  id,
  role,
  parts: [{ type: 'text', text: `text of ${id}` }],
});

beforeEach(async () => {
  vi.restoreAllMocks();
  db = freshDb();
  vi.spyOn(database, 'getDatabase').mockReturnValue(db);
  vi.spyOn(chatLogins, 'assertChatLogin').mockResolvedValue(undefined);
  vi.spyOn(names, 'autoNameSubChat').mockResolvedValue(undefined);
  vi.spyOn(names, 'maybeNameBuildProjectFromMessage').mockResolvedValue(undefined);
  await db.insert(schema.chats).values({ id: 'c1' });
});

/** Sends `u-new` to a chat holding `stored`; returns the session id its turn was started with. */
async function send(name: string | null, stored: Message[]): Promise<string | undefined> {
  const messages = JSON.stringify(stored);
  await createSubChat(db, { id: 's1', chatId: 'c1', name, sessionId: 'sess-1', messages });
  let sessionId: string | undefined;
  const off = onExecuteRequest((request) => {
    sessionId = request.sessionId;
    request.onExecutionStarted?.();
  });
  await sendMessage({
    chatId: 'c1',
    subChatId: 's1',
    projectId: 'p1',
    history: [],
    trigger: 'submit-message',
    userMessage: { id: 'u-new', role: 'user', parts: [{ type: 'text', text: 'go' }] },
  });
  off();
  return sessionId;
}

it('sends into a saved chat without reading its whole history', async () => {
  const stored = [text('u1'), text('a1', 'assistant')];
  const whole = vi.spyOn(transcripts, 'readTranscript');

  expect(await send('Named', stored)).toBe('sess-1');

  expect(whole).not.toHaveBeenCalled();
  const sent = { id: 'u-new', role: 'user', parts: [{ type: 'text', text: 'go' }] };
  expect((await getSubChatById(db, 's1'))?.messages).toEqual([...stored, sent]);
});

it.each([
  { sends: 1, name: null, namesChat: 1, namesProject: 1 },
  { sends: 1, name: 'Named', namesChat: 0, namesProject: 1 },
  { sends: 2, name: null, namesChat: 0, namesProject: 1 },
  { sends: 5, name: null, namesChat: 0, namesProject: 1 },
  { sends: 6, name: null, namesChat: 0, namesProject: 0 },
])('names from user message $sends of a chat named $name', async (row) => {
  const earlier = Array.from({ length: row.sends - 1 }, (_, i) => text(`u${i}`));

  await send(row.name, [...earlier, text('a1', 'assistant')]);
  await vi.waitFor(() =>
    expect(names.maybeNameBuildProjectFromMessage).toHaveBeenCalledTimes(row.namesProject),
  );

  expect(names.autoNameSubChat).toHaveBeenCalledTimes(row.namesChat);
});
