import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { updateSubChatMessages } from '../../../db/repos/sub-chats';
import { chats, subChats } from '../../../db/schema';
import { botRouter } from '../../../trpc/routers/bot';
import { startBot, stopBot } from '../..';
import { insertBotChat } from '../../store';
import { TestHost } from '../../test-host';
import { homeHost } from '../host';
import { readHome } from '../store';

const HOUR = 60 * 60_000;
let host: TestHost;
let accountId: string | null;

beforeEach(async () => {
  host = new TestHost();
  await startBot();
  const { chatId } = await botRouter.createCaller({ getWindow: () => null }).home();
  accountId = host.db.select().from(chats).where(eq(chats.id, chatId)).get()?.accountId ?? null;
});
afterEach(stopBot);

/** `hoursAgo` null: a reply that kept no time, as only those of Claude do. */
type Message = { by: 'owner' | 'agent' | 'flow'; text: string; hoursAgo?: number | null };

async function chat(name: string, messages: Message[], given = {}): Promise<string> {
  const ids = insertBotChat(host.db, { name, accountId, archivedAt: null, ...given });
  const stored = messages.map(({ by, text, hoursAgo = 0 }) => ({
    id: randomUUID(),
    role: by === 'agent' ? ('assistant' as const) : ('user' as const),
    parts: [{ type: 'text', text }],
    metadata: {
      ...(by === 'agent' && hoursAgo !== null && { startedAt: host.now - hoursAgo * HOUR }),
      ...(by === 'flow' && { source: 'flow-dispatch' }),
    },
  }));
  await updateSubChatMessages(host.db, ids.subChatId, () => stored);
  return ids.subChatId;
}

const asked = async (): Promise<string> => {
  const { content } = await host.use('their_chats');
  return content.map((part) => ('text' in part ? part.text : '')).join('');
};

it('tells what the owner wrote last in each chat, when, and how it stands', async () => {
  await chat('Shop banner', [
    { by: 'owner', text: 'Use the green one' },
    { by: 'agent', text: 'Done.', hoursAgo: 3 },
  ]);
  const invoice = await chat('Invoice PDF', [
    { by: 'owner', text: 'The total falls off page 2' },
    { by: 'agent', text: 'I moved it up.', hoursAgo: 2 },
    { by: 'owner', text: 'Still, try a smaller font' },
    { by: 'agent', text: 'It fits now.', hoursAgo: 1 },
  ]);
  const said = await asked();
  expect(said.indexOf('Invoice PDF')).toBeLessThan(said.indexOf('Shop banner'));
  expect(said).toContain('"at":"Wed, 10 Jun 2026, 11:00","words":"Still, try a smaller font"');
  expect(said).toContain('"at":"Wed, 10 Jun 2026, 10:00","words":"The total falls off page 2"');
  expect(said).toContain('answered, not read yet');
  // The agent's words are not the owner's, and can be anyone's.
  expect(said).not.toContain('It fits now');

  homeHost.isAsking = (subChatId) => subChatId === invoice;
  expect(await asked()).toContain('waits for the owner');
});

it('tells of a chat whose replies kept no time, or that has no reply yet', async () => {
  const at = new Date(host.now - HOUR / 2);
  const isAt = async (id: string) =>
    void host.db.update(subChats).set({ updatedAt: at }).where(eq(subChats.id, id)).run();
  await isAt(
    await chat('Other tool', [
      { by: 'owner', text: 'Sort the photos' },
      { by: 'agent', text: 'Done.', hoursAgo: null },
      { by: 'owner', text: 'By year, please' },
      { by: 'agent', text: 'Done.', hoursAgo: null },
    ]),
  );
  await isAt(await chat('Just now', [{ by: 'owner', text: 'Book a van' }]));
  const said = await asked();
  expect(said).toContain('"at":"Wed, 10 Jun 2026, 11:30","words":"Book a van"');
  expect(said).toContain(
    '{"at":"Wed, 10 Jun 2026, 11:30","words":"By year, please"},{"at":"unknown","words":"Sort the photos"}',
  );
});

it('leaves out what the owner did not write, the bot itself, and archived chats', async () => {
  await chat('Nightly check', [
    { by: 'flow', text: 'Run the nightly check' },
    { by: 'agent', text: 'All fine.' },
  ]);
  const old = { archivedAt: new Date() };
  await chat(
    'Old',
    [
      { by: 'owner', text: 'Old words' },
      { by: 'agent', text: 'Ok.' },
    ],
    old,
  );
  await host.say('What was I doing?');
  const home = readHome(host.db);
  await updateSubChatMessages(host.db, home!.subChatId, (all) => [
    ...all,
    { id: randomUUID(), role: 'assistant', parts: [], metadata: { startedAt: host.now } },
  ]);
  const said = await asked();
  for (const words of ['Nightly', 'Old', 'What was I doing']) expect(said).not.toContain(words);
});

it('names a chat with another login, without what was written in it', async () => {
  const messages: Message[] = [
    { by: 'owner', text: 'The secret plan' },
    { by: 'agent', text: 'Ok.' },
  ];
  await chat('Work', messages, { accountId: null });
  const said = await asked();
  expect(said).toContain('Work');
  expect(said).toContain('another login');
  expect(said).not.toContain('secret plan');
});
