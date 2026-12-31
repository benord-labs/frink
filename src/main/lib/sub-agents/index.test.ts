import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiProviderId } from '../../../shared/lib/ai-providers';
import type { SubAgentJob, SubAgentLink } from '../../../shared/types/sub-agents';
import * as database from '../db';
import { setHomeTools } from '../bot/home/registry';
import { saveMemory } from '../bot/store';
import { listLinkedProjects } from '../db/repos/chat-linked-projects';
import { setPreference } from '../db/repos/composer-settings';
import { archiveChat, getChatById, updateChat } from '../db/repos/chats';
import { getSubAgent, type SubAgentRow, updateSubAgent } from '../db/repos/sub-agents';
import { seedParent, seedSubAgent } from '../db/repos/sub-agents/test-fixtures';
import { readTranscript, transcriptHasMessage } from '../db/repos/sub-chat-messages';
import { appendUserMessage, updateSubChatMessages } from '../db/repos/sub-chats';
import {
  chatLinkedProjects,
  chats,
  claudeCodeCredentials,
  type NewChat,
  projectAiAccounts,
  projects,
  subChats,
} from '../db/schema';
import { BOT_HOME_KEY } from '../db/schema/bot-jobs';
import { freshDb, type TestDb } from '../db/test-utils/fresh-db';
import * as client from '../socket/client';
import { ChatBusyError, DuplicateMessageError } from '../socket/execution/send-admission';
import { emitLiveChatEvent, TURN_SENT, TURN_STEERED } from '../socket/streaming/live-stream/events';
import { createPendingPermissionRequestBroker } from '../socket/streaming/pending-permission/request';
import { claudeWithinParent, codexWithinParent, launchEnv, withinParent } from './connectors';
import { SUB_AGENT_TIMING, subAgentHost } from './host';
import {
  followUp,
  onTurnSent,
  openSubAgents,
  readSubAgent,
  settleOnBoot,
  startSubAgent,
  stopSubAgent,
  stopSubAgentsOf,
} from './index';

type Payload = Parameters<typeof subAgentHost.send>[0];

const HOST = { ...subAgentHost };
const TIMING = { ...SUB_AGENT_TIMING };
const PARENT = { chatId: 'parent', subChatId: 'parent-1' };
const PNG = Buffer.from('\x89PNG\r\n\x1a\n and its pixels', 'latin1');

let db: TestDb;
let folder: string;
let now: number;
/** What each tab does now; a tab that is not here is idle. */
let doing: Map<string, 'running' | 'background'>;
let sent: Payload[];
let stopped: string[];
let errors: Map<string, string>;
let quitting: boolean;

/** Frink's own send, as far as a turn of the pretend agent needs it. */
async function send(payload: Payload, beforeSend: () => Promise<void>): Promise<void> {
  const { subChatId, userMessage, trigger } = payload;
  const isSaved = trigger === 'regenerate-message';
  if (!isSaved && transcriptHasMessage(db, subChatId, userMessage.id))
    throw new DuplicateMessageError();
  if (doing.get(subChatId) === 'running') throw new ChatBusyError();
  await beforeSend();
  if (!isSaved) await appendUserMessage(db, subChatId, { ...userMessage, role: 'user' });
  doing.set(subChatId, 'running');
  sent.push(payload);
  onTurnSent(subChatId);
}

beforeEach(() => {
  db = freshDb();
  folder = mkdtempSync(join(tmpdir(), 'sub-agents-'));
  now = 1_000_000;
  doing = new Map();
  sent = [];
  stopped = [];
  errors = new Map();
  quitting = false;
  vi.spyOn(database, 'getDatabase').mockReturnValue(db);
  vi.spyOn(client, 'broadcastToRenderer').mockImplementation(() => undefined);
  Object.assign(SUB_AGENT_TIMING, { pollMs: 1, wakeMs: 1 });
  Object.assign(subAgentHost, {
    now: () => now,
    send,
    activityOf: (tab: string) => doing.get(tab) ?? 'idle',
    isMidWork: async (tab: string) => doing.get(tab) === 'running',
    stopTurns: async (tabs: string[]) => {
      stopped.push(...tabs);
      for (const tab of tabs) doing.delete(tab);
    },
    turnError: (tab: string) => errors.get(tab) ?? null,
    isQuitting: () => quitting,
    mayCarryOn: () => true,
    keepFile: async (_tab: string, path: string) => path,
    smallerPictures: () => [],
  } satisfies Partial<typeof subAgentHost>);
  const login = (id: string, type: AiProviderId, isDefault = false) =>
    db.insert(claudeCodeCredentials).values({ id, type, isDefault }).run();
  login('claude', 'claude-code', true);
  login('codex-old', 'codex');
  login('codex', 'codex', true);
  db.insert(projects)
    .values([
      { id: 'shop', name: 'Stockroom', path: folder },
      { id: 'site', name: 'Site', path: join(folder, 'site') },
    ])
    .run();
});

afterEach(async () => {
  // Lets what still follows a turn see that Frink closes, before the next test opens its own.
  quitting = true;
  await new Promise((resolve) => setTimeout(resolve, 10));
  Object.assign(subAgentHost, HOST);
  Object.assign(SUB_AGENT_TIMING, TIMING);
  setHomeTools(null);
  rmSync(folder, { recursive: true, force: true });
  vi.restoreAllMocks();
});

const parentChat = (chat: Partial<NewChat> = {}) =>
  seedParent(db, 'parent', {
    provider: 'claude-code',
    accountId: 'claude',
    projectId: 'shop',
    composerAutoMode: false,
    ...chat,
  });

const job = (over: Partial<SubAgentJob> = {}): SubAgentJob => ({
  task: 'Put the phone on a clean desk.\nKeep every mark.',
  agent: 'codex',
  model: null,
  title: 'Clean desk photo',
  files: [],
  projectId: null,
  sending: null,
  ...over,
});

const linkOf = (given: SubAgentLink | { refused: string }): SubAgentLink => {
  if ('refused' in given) throw new Error(given.refused);
  return given;
};

/** Starts a job, and gives the row that follows it. */
async function start(over: Partial<SubAgentJob> = {}): Promise<SubAgentRow> {
  return rowOf(linkOf(await startSubAgent(PARENT, job(over))).id);
}

function rowOf(id: string): SubAgentRow {
  const row = getSubAgent(db, id);
  if (!row) throw new Error('It is gone.');
  return row;
}

const text = (said: string) => ({ type: 'text', text: said });
type StepInput = { prompt?: string; file_path?: string; changes?: { path: string }[] };
const step = (tool: string, input: StepInput, output: { path?: string } = {}) => ({
  type: `tool-${tool}`,
  toolCallId: tool,
  state: 'output-available',
  input,
  output,
});

let replies = 0;
/** The agent in a tab says its last words. */
async function finish(tab: string, parts: object[] = [text('Done.')], failed = false) {
  const metadata = failed ? { resultSubtype: 'error' } : {};
  const reply = { id: `reply-${++replies}`, role: 'assistant' as const, parts, metadata };
  await updateSubChatMessages(db, tab, (all) => [...all, reply]);
  doing.delete(tab);
}

const isNow = (id: string, state: SubAgentRow['state']) =>
  vi.waitFor(() => expect(rowOf(id).state).toBe(state));
/** Long enough for several looks at every tab. */
const aWhile = () => new Promise((resolve) => setTimeout(resolve, 40));
const wakes = () => sent.filter(({ subChatId }) => subChatId === 'parent-1');

async function ownerWrites(chat: { chatId: string; subChatId: string }, said: string) {
  const userMessage = { id: `owner-${sent.length}`, role: 'user' as const, parts: [text(said)] };
  await subAgentHost.send({ ...chat, projectId: '', userMessage }, async () => undefined);
}

describe('starting a job', () => {
  it('opens a chat beside the parent, in its folder and with its own choices', async () => {
    parentChat({ worktreePath: folder, branch: 'b', baseBranch: 'main' });

    const given = linkOf(await startSubAgent(PARENT, job()));
    const row = rowOf(given.id);

    expect(given).toEqual({
      id: row.id,
      chatId: row.chatId,
      agent: 'codex',
      model: null,
      title: 'Clean desk photo',
    });
    expect(await getChatById(db, row.chatId)).toMatchObject({
      name: 'Clean desk photo',
      provider: 'codex',
      accountId: 'codex',
      projectId: 'shop',
      worktreePath: folder,
      branch: 'b',
      composerModelId: null,
      composerAutoMode: false,
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      chatId: row.chatId,
      subChatId: row.subChatId,
      projectId: 'shop',
      userMessage: { metadata: { source: 'sub-agent' } },
    });
    const [frame] = sent[0].userMessage.parts;
    expect(frame.text).toContain('You are a sub-agent');
    expect(frame.text).toContain('Keep every mark.');
    expect(row).toMatchObject({ state: 'working', fromSeq: 0 });
  });

  it('keeps the parent’s model and login on its own provider, but never Ultra', async () => {
    db.insert(claudeCodeCredentials).values({ id: 'second', type: 'claude-code' }).run();
    parentChat({ accountId: 'second', composerModelId: 'opus-5.6-max-ultra' });

    const same = await start({ agent: 'claude-code', title: null });
    const asked = await start({ agent: 'claude-code', model: 'haiku' });

    expect(await getChatById(db, same.chatId)).toMatchObject({
      name: 'Put the phone on a clean desk.',
      accountId: 'second',
      composerModelId: 'opus-5.6-max',
    });
    expect((await getChatById(db, asked.chatId))?.composerModelId).toBe('haiku');
  });

  it('leaves Auto on only when the owner left it on for the parent', async () => {
    parentChat({ composerAutoMode: null });
    const row = await start();
    expect((await getChatById(db, row.chatId))?.composerAutoMode).toBe(true);
  });

  it('takes the login of the project when it is of that provider, and none of another one', async () => {
    parentChat();
    db.insert(projectAiAccounts).values({ projectId: 'shop', accountId: 'codex-old' }).run();
    const row = await start();
    expect((await getChatById(db, row.chatId))?.accountId).toBe('codex-old');

    expect(await startSubAgent(PARENT, job({ agent: 'copilot' }))).toEqual({
      refused: expect.stringContaining('no GitHub Copilot CLI login'),
    });
  });

  it('works in another project only for the bot', async () => {
    parentChat({ projectId: null });
    expect(await startSubAgent(PARENT, job({ projectId: 'site' }))).toHaveProperty('refused');
    expect(sent).toEqual([]);

    setPreference(db, BOT_HOME_KEY, PARENT);
    const row = await start({ projectId: 'site' });
    expect((await getChatById(db, row.chatId))?.projectId).toBe('site');
    expect(sent[0].projectId).toBe('site');
  });

  it('has the owner’s standing instructions with every job of the bot, and of no other chat', async () => {
    saveMemory(db, 'Never give anyone my address.');
    parentChat({ projectId: null });
    await start();
    setPreference(db, BOT_HOME_KEY, PARENT);
    const row = await start();
    doing.delete(row.subChatId);
    updateSubAgent(db, row.id, { state: 'done' });
    await followUp(PARENT, {
      id: row.id,
      task: 'Now answer the mail.',
      files: [],
      sending: 'draft',
    });

    const texts = sent.map(({ userMessage }) => userMessage.parts[0].text);
    expect(texts.map((text) => text?.includes('Never give anyone my address.'))).toEqual([
      false,
      true,
      true,
    ]);
    expect(sent[2].userMessage.metadata?.job).toBe('Now answer the mail.');
  });

  it('says in every job what may be sent, and keeps it until the next one', async () => {
    parentChat({ projectId: null });
    const row = await start({ sending: 'draft' });
    expect(rowOf(row.id).sending).toBe('draft');
    expect(sent[0].userMessage.parts[0].text).toContain('Send nothing to anybody in this job');
    await finish(row.subChatId);
    await isNow(row.id, 'done');
    await followUp(PARENT, { id: row.id, task: 'Send it.', files: [], sending: 'send' });
    expect(rowOf(row.id).sending).toBe('send');
    expect(sent.at(-1)?.userMessage.parts[0].text).toContain('and nothing else');
  });

  it('lets the owner have a draft sent from its own chat, once they see the words', async () => {
    parentChat({ projectId: null });
    const row = await start({ sending: 'draft' });
    await finish(row.subChatId);
    await vi.waitFor(() => expect(wakes()).toHaveLength(1));
    await finish('parent-1');
    await ownerWrites(row, 'Good, send it');
    expect(rowOf(row.id)).toMatchObject({ state: 'working', sending: 'show' });
  });

  it('tells its chat what the agent wrote, without Frink’s own instructions', async () => {
    parentChat();
    const notes = join(folder, 'notes.txt');
    writeFileSync(notes, 'Crack in the corner.');

    await start({ files: [notes] });

    expect(sent[0].userMessage.metadata).toEqual({
      source: 'sub-agent',
      job: `Put the phone on a clean desk.\nKeep every mark.\n\nFiles for it:\n${notes}`,
    });
  });

  it('hands over pictures as pictures and other files by path', async () => {
    parentChat();
    const photo = join(folder, 'phone.png');
    const notes = join(folder, 'notes.txt');
    writeFileSync(photo, PNG);
    writeFileSync(notes, 'Crack in the corner.');

    await start({ files: [photo, notes] });

    const [frame, ...pictures] = sent[0].userMessage.parts;
    expect(frame.text).toContain(`Files for it:\n${photo}\n${notes}`);
    expect(pictures).toEqual([
      { type: 'file', mimeType: 'image/png', data: PNG.toString('base64'), filename: 'phone.png' },
    ]);
  });

  it('sends a smaller copy of a picture that is too large, beside the path of the whole one', async () => {
    parentChat();
    const photo = join(folder, 'big.png');
    writeFileSync(photo, Buffer.concat([PNG, Buffer.alloc(6 * 1024 * 1024)]));
    subAgentHost.smallerPictures = (path) => [
      Buffer.alloc(6 * 1024 * 1024),
      Buffer.from(basename(path)),
    ];

    await start({ files: [photo] });

    expect(sent[0].userMessage.parts.slice(1)).toEqual([
      expect.objectContaining({
        mimeType: 'image/jpeg',
        data: Buffer.from('big.png').toString('base64'),
      }),
    ]);
  });

  it('leaves nothing behind when it cannot start', async () => {
    parentChat();
    subAgentHost.send = async () => {
      throw new Error("This chat's login was removed");
    };
    expect(await startSubAgent(PARENT, job())).toEqual({
      refused: "The sub-agent could not start: This chat's login was removed",
    });
    expect(db.select().from(chats).all()).toHaveLength(1);
  });

  it('does not start a job that was stopped while its message was sent', async () => {
    parentChat();
    subAgentHost.send = async (payload, beforeSend) => {
      await stopSubAgentsOf(['parent-1']);
      await send(payload, beforeSend);
    };
    expect(await startSubAgent(PARENT, job())).toEqual({
      refused: 'It was stopped before it could start.',
    });
    expect(sent).toEqual([]);
  });
});

describe('the end of a job', () => {
  it('is over once its tab is quiet, and gives the whole last reply and what was made', async () => {
    parentChat();
    const row = await start();
    const made = join(folder, 'made.png');
    const list = join(folder, 'list.csv');
    writeFileSync(made, PNG);
    writeFileSync(list, 'a,b');
    await finish(row.subChatId, [
      text('Here is the plan.'),
      step('ImageGeneration', { prompt: '' }, { path: made }),
      step('ImageGeneration', { prompt: '' }, { path: join(folder, 'gone.png') }),
      step('Write', { file_path: 'list.csv' }),
      step('Edit', { changes: [{ path: list }] }),
      { ...step('Write', { file_path: made }), state: 'output-error' },
      text('It is on a clean desk.'),
    ]);
    await isNow(row.id, 'done');

    expect(await readSubAgent(PARENT, row.id)).toEqual({
      state: 'done',
      answer: 'Here is the plan.\n\nIt is on a clean desk.',
      pictures: [made],
      files: [list],
      problem: null,
      picturesShown: false,
      isAsking: false,
    });
  });

  it('still asks when its turn is over but a card of it waits for the owner', async () => {
    parentChat();
    const row = await start();
    const { chatId, subChatId } = row;
    const cards = createPendingPermissionRequestBroker({
      getExecutionSignal: () => undefined,
      onResponse: () => undefined,
      sendDismiss: () => undefined,
      sendRequest: () => undefined,
    });
    const answer = cards.request(
      {
        chatId,
        subChatId,
        requestId: 'send-1',
        type: 'mcp_tool',
        path: 'browser_act',
        operation: 'mcp_tool',
      },
      null,
    );
    expect(await readSubAgent(PARENT, row.id)).toMatchObject({
      state: 'needs_permission',
      isAsking: true,
    });
    await finish(subChatId, [text('It waits for them.')]);
    await isNow(row.id, 'done');

    const asking = { state: 'done', answer: 'It waits for them.', isAsking: true };
    expect(await readSubAgent(PARENT, row.id)).toMatchObject(asking);
    cards.drain();
    await answer;
    expect(await readSubAgent(PARENT, row.id)).toMatchObject({ ...asking, isAsking: false });
  });

  it('is not over while it waits for work it left running', async () => {
    parentChat();
    const row = await start();
    await finish(row.subChatId);
    doing.set(row.subChatId, 'background');
    await aWhile();
    expect(rowOf(row.id).state).toBe('working');
    doing.delete(row.subChatId);
    await isNow(row.id, 'done');
  });

  it('says why it failed, also when it said nothing', async () => {
    parentChat();
    const silent = await start();
    errors.set(silent.subChatId, 'Codex is not signed in.');
    doing.delete(silent.subChatId);
    const cut = await start();
    await finish(cut.subChatId, [text('I was')], true);
    await isNow(silent.id, 'failed');
    await isNow(cut.id, 'failed');

    expect(await readSubAgent(PARENT, silent.id)).toMatchObject({
      state: 'failed',
      answer: '',
      problem: 'Codex is not signed in.',
    });
    expect(await readSubAgent(PARENT, cut.id)).toMatchObject({
      answer: 'I was',
      problem: 'It stopped before it was done.',
    });
  });

  it('is stopped after an hour', async () => {
    parentChat();
    const [stuck, serving] = [await start(), await start()];
    await finish(serving.subChatId, [text('The page is up.')]);
    doing.set(serving.subChatId, 'background');
    now += SUB_AGENT_TIMING.turnMs + 10;
    await isNow(stuck.id, 'failed');
    await isNow(serving.id, 'done');

    expect(rowOf(stuck.id).problem).toContain('over an hour');
    expect(stopped.sort()).toEqual([stuck.subChatId, serving.subChatId].sort());
  });

  it('is left for the next launch once Frink closes', async () => {
    parentChat();
    const row = await start();
    quitting = true;
    await finish(row.subChatId);
    await aWhile();
    expect(rowOf(row.id).state).toBe('working');
  });
});

describe('waking the parent', () => {
  it('tells it once, when it is idle, with what a card needs to show it', async () => {
    parentChat();
    const row = await start();
    doing.set('parent-1', 'running');
    await finish(row.subChatId);
    await isNow(row.id, 'done');
    await aWhile();
    expect(wakes()).toEqual([]);

    doing.delete('parent-1');
    await vi.waitFor(() => expect(wakes()).toHaveLength(1));
    expect(wakes()[0]).toMatchObject({
      chatId: 'parent',
      projectId: 'shop',
      userMessage: {
        metadata: {
          source: 'sub-agent',
          subAgent: {
            id: row.id,
            chatId: row.chatId,
            agent: 'codex',
            model: null,
            title: 'Clean desk photo',
            state: 'done',
          },
        },
      },
    });
    expect(wakes()[0].userMessage.parts[0].text).toContain(`(id ${row.id}) has finished`);
    await finish('parent-1');
    await aWhile();
    expect(wakes()).toHaveLength(1);
    expect(rowOf(row.id)).toMatchObject({ wakes: 1, toldAt: now });
  });

  it('is not needed once the parent has read the answer', async () => {
    parentChat();
    const row = await start();
    doing.set('parent-1', 'running');
    const reading = readSubAgent(PARENT, row.id, { waitSeconds: 45 });
    await finish(row.subChatId);
    expect(await reading).toMatchObject({ state: 'done', answer: 'Done.' });
    doing.delete('parent-1');
    await aWhile();
    expect(wakes()).toEqual([]);
  });

  it('is left out for a stop, and for a parent that was archived', async () => {
    parentChat();
    const [first, second] = [await start(), await start()];
    expect(await stopSubAgent(PARENT, first.id)).toEqual({ state: 'stopped' });
    expect(stopped).toEqual([first.subChatId]);
    doing.set('parent-1', 'running');
    await finish(second.subChatId);
    await isNow(second.id, 'done');
    archiveChat(db, 'parent');
    doing.delete('parent-1');
    await aWhile();
    expect(wakes()).toEqual([]);
    expect(rowOf(first.id).state).toBe('stopped');
  });

  it('starts the turn at the next try when the first saved its message only', async () => {
    parentChat();
    const row = await start();
    let tries = 0;
    subAgentHost.send = async (payload, beforeSend) => {
      if (++tries > 1) return send(payload, beforeSend);
      await appendUserMessage(db, payload.subChatId, { ...payload.userMessage, role: 'user' });
      throw new Error('Chat execution is not ready.');
    };
    await finish(row.subChatId);

    await vi.waitFor(() => expect(wakes()).toHaveLength(1));
    expect(wakes()[0].trigger).toBe('regenerate-message');
    expect(readTranscript(db, 'parent-1').messages).toHaveLength(1);
    expect(rowOf(row.id)).toMatchObject({ wakes: 1, toldAt: now });
  });

  it('may happen again once the owner wrote into the reply it is writing', async () => {
    const close = openSubAgents();
    parentChat();
    const row = await start();
    updateSubAgent(db, row.id, { wakes: 5 });
    emitLiveChatEvent(TURN_STEERED, { subChatId: 'other-1' });
    expect(rowOf(row.id).wakes).toBe(5);

    emitLiveChatEvent(TURN_STEERED, { subChatId: 'parent-1' });

    expect(rowOf(row.id).wakes).toBe(0);
    close();
  });

  it('ends after five without a word from the owner', async () => {
    parentChat();
    const row = await start();
    updateSubAgent(db, row.id, { wakes: 5 });
    await finish(row.subChatId);
    await isNow(row.id, 'done');
    await aWhile();
    expect(wakes()).toEqual([]);

    await ownerWrites(PARENT, 'How is it going?');
    expect(rowOf(row.id).wakes).toBe(0);
    await finish('parent-1');
    await followUp(PARENT, { id: row.id, task: 'Once more', files: [], sending: null });
    await finish(row.subChatId);
    await vi.waitFor(() => expect(wakes()).toHaveLength(2));
    expect(rowOf(row.id).wakes).toBe(1);
  });
});

describe('the next job', () => {
  it('goes on in the same chat, as the parent is set now', async () => {
    parentChat({ worktreePath: folder });
    const row = await start();
    await finish(row.subChatId, [text('First answer')]);
    await isNow(row.id, 'done');
    await readSubAgent(PARENT, row.id);
    updateSubAgent(db, row.id, { picturesShown: true });
    db.update(subChats).set({ sessionId: 's1' }).where(eq(subChats.id, row.subChatId)).run();
    await updateChat(db, 'parent', { composerAutoMode: true, worktreePath: null });

    const link = linkOf(
      await followUp(PARENT, { id: row.id, task: 'Now a dark desk', files: [], sending: null }),
    );

    expect(link).toMatchObject({ id: row.id, chatId: row.chatId, title: 'Clean desk photo' });
    expect(await getChatById(db, row.chatId)).toMatchObject({
      composerAutoMode: true,
      worktreePath: null,
    });
    const tab = db.select().from(subChats).where(eq(subChats.id, row.subChatId)).get();
    expect(tab?.sessionId).toBeNull();
    expect(rowOf(row.id)).toMatchObject({
      state: 'working',
      fromSeq: 2,
      toldAt: null,
      picturesShown: false,
    });
    await finish(row.subChatId, [text('Second answer')]);
    await isNow(row.id, 'done');
    expect(await readSubAgent(PARENT, row.id)).toMatchObject({ answer: 'Second answer' });
  });

  it('has the projects linked to the parent now, and no other', async () => {
    parentChat();
    const link = (chatId: string, projectId: string) =>
      db.insert(chatLinkedProjects).values({ chatId, projectId }).run();
    const linked = (chatId: string) => listLinkedProjects(db, chatId).map(({ id }) => id);
    db.insert(projects).values({ id: 'books', name: 'Books', path: '/books' }).run();
    link('parent', 'site');
    const row = await start();
    expect(linked(row.chatId)).toEqual(['site']);
    await finish(row.subChatId);
    await isNow(row.id, 'done');

    db.delete(chatLinkedProjects).where(eq(chatLinkedProjects.chatId, 'parent')).run();
    link('parent', 'books');
    linkOf(await followUp(PARENT, { id: row.id, task: 'Read it again', files: [], sending: null }));

    expect(linked(row.chatId)).toEqual(['books']);
    expect(linked('parent')).toEqual(['books']);
  });

  it('is refused while it works, and by any other chat', async () => {
    parentChat();
    seedParent(db, 'other');
    const row = await start();
    const next = { id: row.id, task: 'More', files: [], sending: null };
    const other = { chatId: 'other', subChatId: 'other-1' };
    expect(await followUp(PARENT, next)).toEqual({ refused: expect.stringMatching(/at work/) });
    for (const refused of [
      await followUp(other, next),
      await readSubAgent(other, row.id),
      await stopSubAgent(other, row.id),
    ])
      expect(refused).toEqual({ refused: expect.stringContaining('has no sub-agent') });
  });

  it('leaves the last one as it was when it cannot start', async () => {
    parentChat();
    const row = await start();
    await finish(row.subChatId);
    await isNow(row.id, 'done');
    await readSubAgent(PARENT, row.id);
    const before = rowOf(row.id);
    subAgentHost.keepFile = async () => {
      throw new Error("Frink couldn't open this file.");
    };
    expect(
      await followUp(PARENT, { id: row.id, task: 'More', files: ['/gone'], sending: null }),
    ).toEqual({
      refused: expect.stringContaining("couldn't open this file"),
    });
    expect(rowOf(row.id)).toEqual(before);
  });

  it('may come from the owner too, and its answer is told to the parent again', async () => {
    parentChat();
    const row = await start();
    await finish(row.subChatId);
    await vi.waitFor(() => expect(wakes()).toHaveLength(1));
    await finish('parent-1');

    await ownerWrites(row, 'Make it brighter');
    expect(rowOf(row.id)).toMatchObject({ state: 'working', fromSeq: 2 });
    await finish(row.subChatId, [text('Brighter now.')]);
    await vi.waitFor(() => expect(wakes()).toHaveLength(2));
    expect(await readSubAgent(PARENT, row.id)).toMatchObject({ answer: 'Brighter now.' });
  });

  it('from the owner leaves what the parent has yet to hear', async () => {
    parentChat();
    const row = await start();
    const made = join(folder, 'made.png');
    writeFileSync(made, PNG);
    doing.set('parent-1', 'running');
    await finish(row.subChatId, [
      step('ImageGeneration', { prompt: '' }, { path: made }),
      text('It is on a clean desk.'),
    ]);
    await isNow(row.id, 'done');

    await ownerWrites(row, 'Thanks');
    await finish(row.subChatId, [text('You are welcome.')]);
    await isNow(row.id, 'done');

    expect(await readSubAgent(PARENT, row.id)).toMatchObject({
      answer: 'It is on a clean desk.\n\nYou are welcome.',
      pictures: [made],
    });
  });

  it('from the owner in the middle of one keeps what was made before it', async () => {
    parentChat();
    const row = await start();
    const made = join(folder, 'made.png');
    writeFileSync(made, PNG);
    await finish(row.subChatId, [step('ImageGeneration', { prompt: '' }, { path: made })]);

    await ownerWrites(row, 'Only one, please');
    await finish(row.subChatId, [text('Here it is.')]);
    await isNow(row.id, 'done');

    expect(await readSubAgent(PARENT, row.id)).toMatchObject({
      answer: 'Here it is.',
      pictures: [made],
    });
  });

  it('failed when nothing was said to it, whatever an earlier reply said', async () => {
    parentChat();
    const row = await start();
    doing.set('parent-1', 'running');
    await finish(row.subChatId, [text('First answer')]);
    await isNow(row.id, 'done');

    await ownerWrites(row, 'And a dark one');
    doing.delete(row.subChatId);
    await isNow(row.id, 'failed');

    expect(await readSubAgent(PARENT, row.id)).toMatchObject({ answer: 'First answer' });
  });
});

describe('reading it while it works', () => {
  it('waits no longer than asked, or until the turn that asks is stopped', async () => {
    parentChat();
    const row = await start();
    const nothing = { state: 'working', answer: '', pictures: [], files: [] };
    expect(await readSubAgent(PARENT, row.id)).toMatchObject(nothing);
    const abort = new AbortController();
    const reading = readSubAgent(PARENT, row.id, { waitSeconds: 45, signal: abort.signal });
    abort.abort();
    expect(await reading).toMatchObject(nothing);
  });
});

describe('a stop by the owner', () => {
  it('stops what the tab started, and tells it nothing of what was over', async () => {
    parentChat();
    const [working, over] = [await start(), await start()];
    doing.set('parent-1', 'running');
    await finish(over.subChatId);
    await isNow(over.id, 'done');

    await stopSubAgentsOf(['parent-1']);
    doing.delete('parent-1');
    await aWhile();

    expect(stopped).toEqual([working.subChatId]);
    expect([rowOf(working.id).state, rowOf(over.id).state]).toEqual(['stopped', 'done']);
    expect(wakes()).toEqual([]);
  });

  it('in the sub-agent’s own chat stops it without waking its parent', async () => {
    const onStop = vi.spyOn(client, 'onStop');
    const close = openSubAgents();
    parentChat();
    const row = await start();
    onStop.mock.calls[0][0]({ chatId: row.chatId, subChatId: row.subChatId });
    doing.delete(row.subChatId);
    await aWhile();
    expect(rowOf(row.id).state).toBe('stopped');
    expect(wakes()).toEqual([]);

    emitLiveChatEvent(TURN_SENT, { subChatId: row.subChatId });
    expect(rowOf(row.id).state).toBe('working');
    close();
  });
});

describe('a new launch', () => {
  it('marks what worked as cut off and tells its parent, but not of old or known news', async () => {
    parentChat();
    seedParent(db, 'quiet', { accountId: 'claude', provider: 'claude-code' });
    const cut = seedSubAgent(db, 'parent', {}, { startedAt: now - 1_000 });
    const old = seedSubAgent(db, 'quiet', {}, { startedAt: now - 25 * 60 * 60_000 });
    seedSubAgent(db, 'quiet', {}, { state: 'done', startedAt: now, toldAt: now });
    seedSubAgent(db, 'quiet', {}, { state: 'stopped', startedAt: now });

    settleOnBoot();

    for (const { id } of [cut, old])
      expect(rowOf(id)).toMatchObject({
        state: 'cut_off',
        endedAt: now,
        problem: expect.stringContaining('Frink closed'),
      });
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    await aWhile();
    expect(sent.map(({ subChatId }) => subChatId)).toEqual(['parent-1']);
    expect(readTranscript(db, 'quiet-1').messages).toEqual([]);
  });

  it('wakes the bot only once its chat has its tools again', async () => {
    parentChat();
    setPreference(db, BOT_HOME_KEY, PARENT);
    seedSubAgent(db, 'parent', {}, { startedAt: now });
    settleOnBoot();
    await aWhile();
    expect(sent).toEqual([]);

    setHomeTools({
      subChatId: 'parent-1',
      prompt: () => '',
      shownAbove: () => null,
      limit: () => null,
      tools: [],
      heard: () => undefined,
      call: () => null,
    });
    await vi.waitFor(() => expect(wakes()).toHaveLength(1));
  });

  it('wakes nobody when chats may not go on by themselves', async () => {
    parentChat();
    const cut = seedSubAgent(db, 'parent', {}, { startedAt: now });
    subAgentHost.mayCarryOn = () => false;
    settleOnBoot();
    await aWhile();
    expect(rowOf(cut.id).state).toBe('cut_off');
    expect(sent).toEqual([]);
  });
});

describe('what a sub-agent is launched with', () => {
  const servers = { frink: 1, calendar: 2 };

  it.each([
    ['copilot', { frink: 1 }],
    ['opencode', { frink: 1 }],
    ['claude-code', servers],
    ['codex', servers],
  ])(
    'gives one of a %s chat the owner’s services only as far as that chat has them',
    (provider, left) => {
      seedParent(db, 'parent', { provider });
      const row = seedSubAgent(db, 'parent');
      expect(withinParent(row.subChatId, servers)).toEqual(left);
      expect(codexWithinParent(row.subChatId) === undefined).toBe(left === servers);
      expect('strictMcpConfig' in claudeWithinParent(row.subChatId)).toBe(left !== servers);
      expect(withinParent('parent-1', servers)).toEqual(servers);
    },
  );

  it('cannot attach a file that its message names, which may be a stranger’s words', () => {
    seedParent(db, 'parent', { provider: 'claude-code' });
    const row = seedSubAgent(db, 'parent');
    expect(launchEnv(row.subChatId)).toEqual({ CLAUDE_CODE_DISABLE_FILE_MENTIONS: '1' });
    expect(launchEnv('parent-1')).toEqual({});
  });

  it('leaves out a plan of its own, which nobody would know to approve', () => {
    seedParent(db, 'parent', { provider: 'claude-code' });
    const row = seedSubAgent(db, 'parent');
    expect(claudeWithinParent(row.subChatId)).toEqual({ disallowedTools: ['EnterPlanMode'] });
    expect(claudeWithinParent('parent-1')).toEqual({});
  });
});
