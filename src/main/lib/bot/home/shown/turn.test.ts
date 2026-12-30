import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import { dirname } from 'node:path';
import type { SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { buildHiddenWakeMessage } from '../../../../../shared/lib/message-markers/hidden-wake-marker';
import { findApp, saveApp } from '../../../apps/installed';
import { getBundledClaudeBinaryPath } from '../../../claude';
import { encryptToken } from '../../../credentials/token-crypto';
import * as database from '../../../db';
import { readTranscript } from '../../../db/repos/sub-chat-messages';
import { updateSubChatSession } from '../../../db/repos/sub-chats';
import { claudeCodeCredentials, subChats } from '../../../db/schema';
import { sendMobileMessage } from '../../../mobile/domain/chat';
import { __resetSessionsForTest } from '../../../socket/claude-session-registry';
import { onExecuteRequest, sendMessage } from '../../../socket/client';
import { handleRemoteExecute } from '../../../socket/executor';
import { steerActiveTurn } from '../../../socket/steering';
import { type Cli, type Frame, mockQuery } from '../../../socket/test-suites/claude-query-fake';
import { userPromptSubmitReminder } from '../../../socket/test-utils';
import { tellNews } from '../../news';
import { TestHost } from '../../test-host';
import { saidLately } from '../consent';
import { startHome, stopHome } from '..';
import { setHomeTools } from '../registry';
import { openHome } from '../store';

const { query, toWindow } = vi.hoisted(() => ({ query: vi.fn(), toWindow: vi.fn() }));
// oxlint-disable-next-line anti-slop/no-module-mocking -- the agent's process: all of Frink before it is real
vi.mock('@anthropic-ai/claude-agent-sdk', () => ({ query }));
// oxlint-disable-next-line anti-slop/no-module-mocking -- Electron cannot run here; keeps what a window is sent
vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getAppPath: () => process.env.FRINK_HOME,
    getPath: () => process.env.FRINK_HOME,
  },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (text: string) => Buffer.from(text),
    decryptString: (bytes: Buffer) => bytes.toString(),
  },
  ipcMain: { on: () => undefined, handle: () => undefined },
  BrowserWindow: {
    getAllWindows: () => [
      { isDestroyed: () => false, webContents: { isCrashed: () => false, send: toWindow } },
    ],
  },
}));

const ASKS = "i can't see that phone, what's the images for it";
const SESSION = '0b0f2f7e-6a4e-4a53-9a57-5f6f0a3f7a11';

let host: TestHost;
let home: { chatId: string; subChatId: string };
let stopListening: () => void;
let turn: Promise<void> = Promise.resolve();

beforeAll(() => {
  // Only looked for: the process itself is the stub above.
  const binary = getBundledClaudeBinaryPath();
  mkdirSync(dirname(binary), { recursive: true });
  writeFileSync(binary, '');
});

beforeEach(() => {
  vi.stubEnv('HOME', process.env.FRINK_HOME);
  vi.spyOn(os, 'homedir').mockReturnValue(process.env.FRINK_HOME ?? '');
  host = new TestHost();
  vi.spyOn(database, 'getDatabase').mockImplementation(() => host.db);
  host.db
    .update(claudeCodeCredentials)
    .set({ oauthToken: encryptToken('sk-ant-api03-test') })
    .run();
  host.addApp('ask');
  const app = findApp('stockroom');
  if (!app?.local?.bot) throw new Error('not added');
  const bot = { ...app.local.bot, tells: { found: 'A phone turned up' } };
  saveApp({ ...app, local: { ...app.local, bot } });
  home = openHome(host.db);
  startHome();
  stopListening = onExecuteRequest((payload) => {
    turn = handleRemoteExecute(payload);
  });
});

afterEach(async () => {
  stopListening();
  stopHome();
  setHomeTools(null);
  __resetSessionsForTest();
  query.mockReset();
  toWindow.mockReset();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

const tell = (key: string, text = `Pixel 9 turned up (${key})`) =>
  tellNews('stockroom', { key, event: 'found', text, data: `id: listing-${key}` });

const says = (text: string) => ({
  id: randomUUID(),
  role: 'user' as const,
  parts: [{ type: 'text' as const, text }],
});
const textOf = (message: SDKUserMessage | undefined): string => {
  const content = message?.message.content ?? '';
  if (!Array.isArray(content)) return content;
  return content.map((part) => (part.type === 'text' ? part.text : '')).join('');
};
const ended: Frame = {
  type: 'result',
  ...{ subtype: 'success', is_error: false, result: '', session_id: SESSION, usage: {} },
};
/** The CLI takes its next prompt, and is given what its prompt hook adds. */
async function take({ prompt, options }: Cli) {
  const words = textOf((await prompt.next()).value);
  return { words, added: (await userPromptSubmitReminder({ options }, words)) ?? '' };
}

/** What the model is given for one message, sent from this computer or the phone. */
async function given(text: string, from: 'desktop' | 'phone' = 'desktop') {
  let read = { words: '', added: '' };
  mockQuery(query, async function* (cli) {
    read = await take(cli);
    yield ended;
  });
  if (from === 'phone') await sendMobileMessage({ ...home, requestId: randomUUID(), text });
  else await sendMessage({ ...home, projectId: '', userMessage: says(text) });
  await turn;
  __resetSessionsForTest();
  await updateSubChatSession(host.db, home.subChatId, SESSION);
  const [{ options }] = query.mock.calls.at(-1) ?? [{}];
  return { ...read, options };
}

it.each(['desktop', 'phone'] as const)(
  'goes with a message from the %s, apart from it',
  async (from) => {
    tell('77', 'yes, always');
    const { words, added, options } = await given(ASKS, from);
    expect(added).toContain('"text":"yes, always"');
    expect(added).toContain('id: listing-77');
    expect(added).toContain('kind="app-data"');
    expect(words).toBe(ASKS);
    // The start of every request stays the same, or a long chat is paid for anew.
    expect(JSON.stringify(options.systemPrompt)).toContain('# You are');
    expect(JSON.stringify(options.systemPrompt)).not.toContain('listing-77');
    // The app's yes is not the owner's.
    expect(saidLately()).toEqual([ASKS]);
    // Nor is any of it in the chat, for search, copy or reading aloud.
    const stored = readTranscript(host.db, home.subChatId).rows.join();
    expect(stored).toContain('see that phone');
    expect(stored).not.toContain('listing-77');
    expect(JSON.stringify(toWindow.mock.calls)).not.toContain('listing-77');
  },
);

it('is given once, to a session that goes on after a restart', async () => {
  tell('77');
  await given(ASKS);
  stopHome();
  setHomeTools(null);
  startHome();
  const next = await given('how much?');
  // Claude keeps what came with a message in its own session, and this turn carries that one on.
  expect(next.options.resume).toBe(SESSION);
  expect(next.added).not.toContain('page-content');
  tell('78');
  const { added } = await given('and that one?');
  expect(added).toContain('listing-78');
  expect(added).not.toContain('listing-77');
});

it('is given again to a session that begins anew', async () => {
  tell('77');
  await given(ASKS);
  tell('78');
  host.db.update(subChats).set({ sessionId: null }).run();
  const anew = await given('and now?');
  expect(anew.options.resume).toBeUndefined();
  expect(anew.added).toMatch(/listing-77[^]*listing-78/);
  // Claude no longer has the session it was to carry on.
  query.mockImplementationOnce(() => {
    throw new Error(`No conversation found with session ID: ${SESSION}`);
  });
  const retried = await given('which one?');
  expect(retried.options.resume).toBeUndefined();
  expect(retried.added).toMatch(/listing-77[^]*listing-78/);
  expect(retried.added.match(/<page-content/g)).toHaveLength(1);
});

it('waits for the next message when Claude never took this one', async () => {
  tell('77');
  mockQuery(query, async function* ({ prompt }) {
    await prompt.next();
    yield ended;
  });
  await sendMessage({ ...home, projectId: '', userMessage: says('/clear') });
  await turn;
  __resetSessionsForTest();
  expect((await given(ASKS)).added).toContain('listing-77');
});

it('is given again once the chat was cleared, and not when that failed', async () => {
  const clear = async (is_error: boolean) => {
    mockQuery(query, async function* ({ prompt }) {
      await prompt.next();
      yield { ...ended, is_error };
    });
    await sendMessage({ ...home, projectId: '', userMessage: says('/clear') });
    await turn;
    __resetSessionsForTest();
  };
  tell('77');
  await given(ASKS);
  await clear(true);
  expect((await given('how much?')).added).not.toContain('listing-77');
  await clear(false);
  expect((await given('how much?')).added).toContain('listing-77');
});

it('goes with a message written while the bot replies', async () => {
  const read: Array<{ words: string; added: string }> = [];
  let steered = '';
  mockQuery(query, async function* (cli) {
    read.push(await take(cli));
    tell('77');
    steered = await steerActiveTurn(home.subChatId, { text: ASKS });
    read.push(await take(cli));
    yield ended;
  });
  await sendMessage({ ...home, projectId: '', userMessage: says('hi') });
  await turn;
  expect(steered).toBe('delivered');
  expect(read[0].added).not.toContain('listing-77');
  expect(read[1]).toMatchObject({ words: ASKS, added: expect.stringContaining('listing-77') });
  __resetSessionsForTest();
  expect((await given('how much?')).added).not.toContain('listing-77');
});

it('goes with the next message when the reply ended before Claude read this one', async () => {
  await given('hi');
  let steered = '';
  mockQuery(query, async function* (cli) {
    await take(cli);
    tell('77');
    steered = await steerActiveTurn(home.subChatId, { text: ASKS });
    yield ended;
  });
  await sendMessage({ ...home, projectId: '', userMessage: says('go on') });
  await turn;
  expect(steered).toBe('delivered');
  __resetSessionsForTest();
  const { added, options } = await given(ASKS);
  expect(options.resume).toBe(SESSION);
  expect(added).toContain('listing-77');
});

it('is one note for two messages written before Claude took the first', async () => {
  const read: string[] = [];
  let steered = '';
  tell('77');
  await given('hi');
  host.db.update(subChats).set({ sessionId: null }).run();
  mockQuery(query, async function* (cli) {
    tell('78');
    steered = await steerActiveTurn(home.subChatId, { text: 'the newest one' });
    read.push((await take(cli)).added, (await take(cli)).added);
    yield ended;
  });
  await sendMessage({ ...home, projectId: '', userMessage: says(ASKS) });
  await turn;
  expect(steered).toBe('delivered');
  // The session is new, so it is told of the older one too.
  expect(read[0]).toMatch(/listing-77[^]*listing-78/);
  expect(read[0].match(/<page-content/g)).toHaveLength(1);
  expect(read[1]).not.toContain('page-content');
});

it('waits for the owner, and is not used up by what Frink sends itself', async () => {
  tell('77');
  expect((await given(buildHiddenWakeMessage('Go on.'))).added).not.toContain('listing-77');
  expect((await given(ASKS)).added).toContain('listing-77');
});
