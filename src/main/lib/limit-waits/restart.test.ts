import { eq } from 'drizzle-orm';
import { seedParent, seedSubAgent } from '../db/repos/sub-agents/test-fixtures';
import { subAgents } from '../db/schema/sub-agents';
import { beforeEach, describe, expect, it } from 'vitest';
import { MAX_AUTO_CARRY_ONS } from '../../../shared/types/limit-wait';
import { createJobChat, insertJob } from '../bot/store';
import { readTranscript } from '../db/repos/sub-chat-messages';
import { appendUserMessage, updateSubChatMessages } from '../db/repos/sub-chats';
import * as schema from '../db/schema';
import { openTurns } from '../db/schema/limit-waits';
import { carryOn } from './carry-on';
import { tickLimitWaits } from './loop';
import { _resetOpenTurnsForTests, freezeOpenTurns } from './open-turns';
import { setLimitWaitArmed, settleWait, tabAwaitsLimit } from './record';
import { restoreCutOffChats } from './restart';
import { getWaitRow, saveCarryOnEnabled, saveOpenTurn } from './store';
import { CUT_SHORT, HOUR, limitWaitWorld, MINUTE, NOW, switchLogin } from './test-fixtures';
import { listWaits } from './view';

const TESTS = { name: 'Command “npm test”', id: null };
const DOCS = { name: 'Agent “fix the docs”', id: 'a1' };

beforeEach(_resetOpenTurnsForTests);

/** Frink opens again, and a minute passes. */
async function relaunch({ world, deps }: ReturnType<typeof limitWaitWorld>) {
  restoreCutOffChats(deps);
  world.clock += MINUTE;
  await tickLimitWaits(deps);
}

/** What the agent of the last chat carried on was sent. */
const told = ({ world }: ReturnType<typeof limitWaitWorld>) =>
  String(world.sent.at(-1)?.userMessage.parts[0]?.text);

describe('restoreCutOffChats', () => {
  it('carries a turn cut off part-way on within the minute, warning about what it had started', async () => {
    const setup = limitWaitWorld();
    await setup.tab('tab', { answer: CUT_SHORT });
    setup.open('tab');
    restoreCutOffChats(setup.deps);
    expect(listWaits(setup.deps, false)).toMatchObject([
      { state: 'waiting', kind: 'continue', resumeAt: NOW + 55_000 },
    ]);
    // A turn settling elsewhere ticks early, and must not cut the person's minute short.
    await tickLimitWaits(setup.deps, false);
    expect(setup.world.sent).toEqual([]);
    setup.world.clock += MINUTE;
    await tickLimitWaits(setup.deps);
    expect(setup.world.sent[0]?.userMessage.metadata).toEqual({
      limitCarryOn: { at: setup.world.clock, cause: 'restart' },
    });
    expect(told(setup)).toContain('confirm it did not take effect');
    expect(told(setup)).not.toMatch(/usage limit|This background work|waiting for an answer/);
    expect(setup.world.db.select().from(openTurns).all()).toEqual([]);
  });

  it('names the background work a waiting chat lost, without calling its finished turn cut short', async () => {
    const setup = limitWaitWorld();
    const steer = { type: 'tool-Steer', toolCallId: 's1', state: 'input-available', input: {} };
    await setup.tab('tab', { answer: [steer, { type: 'text', text: 'Tests are running.' }] });
    const background = [TESTS, DOCS, ...Array.from({ length: 10 }, () => TESTS)];
    setup.open('tab', { running: false, background });
    await relaunch(setup);
    expect(told(setup)).toContain('- Command “npm test”\n- Agent “fix the docs” (id a1)');
    expect(told(setup)).toContain('- and 2 more');
    expect(told(setup)).not.toContain('cut short');
  });

  it('warns about an action a waiting chat was in the middle of when its work woke it', async () => {
    const setup = limitWaitWorld();
    await setup.tab('tab', { answer: CUT_SHORT });
    setup.open('tab', { running: false, background: [TESTS] });
    await relaunch(setup);
    expect(told(setup)).toContain('cut short');
  });

  it('sends the message again only when nothing was answered; work with no session is continued', async () => {
    const setup = limitWaitWorld();
    await setup.tab('unsaved', { answer: null });
    await setup.tab('worked', { answer: CUT_SHORT, sessionId: null });
    for (const id of ['unsaved', 'worked']) setup.open(id);
    await relaunch(setup);
    const sent = new Map(setup.world.sent.map((send) => [send.subChatId, send]));
    expect(sent.get('unsaved')).toMatchObject({
      trigger: 'regenerate-message',
      userMessage: { id: 'p-unsaved' },
    });
    expect(readTranscript(setup.world.db, 'unsaved').messages[0]?.metadata).toEqual({
      limitCarryOn: { at: setup.world.clock, cause: 'restart' },
    });
    expect(sent.get('worked')).not.toHaveProperty('trigger');
  });

  it('starts every chat it cut off in one pass, though they share a login', async () => {
    const setup = limitWaitWorld();
    const ids = ['1', '2', '3', '4', '5', '6', '7'];
    for (const id of ids) {
      await setup.tab(id, { answer: CUT_SHORT });
      setup.open(id);
    }
    await relaunch(setup);
    expect(setup.world.sent.map((send) => send.subChatId).sort()).toEqual(ids);
  });

  it('leaves alone a chat that is archived, run by a task, gone, moved on, or already at its limit', async () => {
    const setup = limitWaitWorld();
    const { world, deps, tab, open } = setup;
    await tab('archived', { answer: CUT_SHORT });
    await world.db.update(schema.chats).set({ archivedAt: new Date() }).run();
    await tab('task', { answer: CUT_SHORT, taskId: 'task-1' });
    await tab('moved', { answer: CUT_SHORT });
    await appendUserMessage(world.db, 'moved', { id: 'p-new', role: 'user', parts: [] });
    await tab('limited', { answer: CUT_SHORT });
    const limit = { resetsAt: NOW + HOUR };
    await settleWait({ subChatId: 'limited', messageId: 'a-limited', limit }, deps);
    const ids = ['archived', 'task', 'moved', 'limited', 'gone'];
    for (const id of ids) open(id);
    await relaunch(setup);
    expect(world.sent).toEqual([]);
    expect(ids.map((id) => getWaitRow(world.db, id)?.restart)).toEqual([
      undefined,
      undefined,
      undefined,
      null,
      undefined,
    ]);
  });

  it('leaves a sub-agent to the chat that started it', async () => {
    const setup = limitWaitWorld();
    await setup.tab('child', { answer: CUT_SHORT });
    seedParent(setup.world.db, 'parent');
    const { id } = seedSubAgent(setup.world.db, 'parent');
    setup.world.db.update(subAgents).set({ subChatId: 'child' }).where(eq(subAgents.id, id)).run();
    setup.open('child');
    await relaunch(setup);
    expect(setup.world.sent).toEqual([]);
  });

  it('waits for the person after a question, a day, or with the setting off, but still says so', async () => {
    const setup = limitWaitWorld();
    const { world, deps, tab, open } = setup;
    for (const id of ['asked', 'old', 'recent']) await tab(id, { answer: CUT_SHORT });
    open('asked', { asking: true });
    open('old', { seenAt: NOW - 25 * HOUR });
    open('recent', { seenAt: NOW - 23 * HOUR });
    await relaunch(setup);
    expect(world.sent.map((send) => send.subChatId)).toEqual(['recent']);
    await tab('off', { answer: CUT_SHORT });
    open('off');
    saveCarryOnEnabled(world.db, false);
    await relaunch(setup);
    expect(world.sent).toHaveLength(1);
    const off = listWaits(deps, false).filter(({ state }) => state === 'off');
    expect(off.map(({ subChatId }) => subChatId).sort()).toEqual(['asked', 'off', 'old']);
    await carryOn('asked', false, deps);
    expect(told(setup)).toContain('Ask it again');
  });

  it('holds other messages while its question is unanswered, on any login, until the chat moves on', async () => {
    const { world, deps, tab, open } = limitWaitWorld();
    for (const id of ['asked', 'off']) await tab(id, { answer: CUT_SHORT });
    open('asked', { asking: true });
    open('off');
    restoreCutOffChats(deps);
    setLimitWaitArmed('off', false, deps);
    expect(await tabAwaitsLimit('off', deps)).toBe(false);
    switchLogin(world.db, 'asked');
    expect(await tabAwaitsLimit('asked', deps)).toBe(true);
    await appendUserMessage(world.db, 'asked', { id: 'p-new', role: 'user', parts: [] });
    expect(await tabAwaitsLimit('asked', deps)).toBe(false);
  });

  it('stops for good once cancelled, however often Frink opens again', async () => {
    const setup = limitWaitWorld();
    await setup.tab('tab', { answer: CUT_SHORT });
    setup.open('tab');
    restoreCutOffChats(setup.deps);
    setLimitWaitArmed('tab', false, setup.deps);
    for (let launch = 0; launch < 3; launch++) await relaunch(setup);
    expect(setup.world.sent).toEqual([]);
    expect(listWaits(setup.deps, false)[0]?.state).toBe('off');
  });

  it('gives a chat its minute again when Frink closed before it was up', async () => {
    const setup = limitWaitWorld();
    await setup.tab('tab', { answer: CUT_SHORT });
    setup.open('tab');
    restoreCutOffChats(setup.deps);
    setup.world.clock += HOUR;
    restoreCutOffChats(setup.deps);
    await tickLimitWaits(setup.deps);
    expect(setup.world.sent).toEqual([]);
    setup.world.clock += MINUTE;
    await tickLimitWaits(setup.deps);
    expect(setup.world.sent).toHaveLength(1);
  });

  it('shows a chat moved to another login as waiting for the person, never as at a limit', async () => {
    const setup = limitWaitWorld();
    await setup.tab('tab', { answer: CUT_SHORT });
    setup.open('tab');
    restoreCutOffChats(setup.deps);
    switchLogin(setup.world.db, 'tab');
    expect(listWaits(setup.deps, false)).toMatchObject([{ state: 'off', resumeAt: null }]);
  });
});

describe('a chat that keeps closing Frink', () => {
  /** The chat is carried on, and its new turn is open for `ranFor` before Frink closes again. */
  async function diesAgain(setup: ReturnType<typeof limitWaitWorld>, ranFor: number) {
    const { world } = setup;
    const count = world.sent.length;
    await relaunch(setup);
    if (world.sent.length === count) return;
    const messageId = `a-${count}`;
    const nudge = world.sent.at(-1)!.userMessage;
    const reply = { id: messageId, role: 'assistant' as const, parts: CUT_SHORT };
    await updateSubChatMessages(world.db, 'tab', (all) => [...all, nudge, reply]);
    const startedAt = world.clock;
    world.clock += ranFor;
    setup.open('tab', { messageId, startedAt });
  }

  it('is left for the person after three quick deaths, and starts over after a long run', async () => {
    const setup = limitWaitWorld();
    await setup.tab('tab', { answer: CUT_SHORT });
    setup.open('tab');
    for (let death = 0; death < 2; death++) await diesAgain(setup, MINUTE);
    await diesAgain(setup, 6 * MINUTE);
    for (let death = 0; death < 6; death++) await diesAgain(setup, MINUTE);
    expect(setup.world.sent).toHaveLength(3 + MAX_AUTO_CARRY_ONS);
    expect(listWaits(setup.deps, false)[0]?.state).toBe('stopped');
  });

  it('has its limit tries counted on their own, and a usage limit is a usage limit again', async () => {
    const setup = limitWaitWorld();
    const { world, deps } = setup;
    await setup.tab('tab', { answer: CUT_SHORT });
    setup.open('tab');
    await diesAgain(setup, MINUTE);
    const limit = { resetsAt: world.clock + HOUR };
    await settleWait({ subChatId: 'tab', messageId: 'a-0', limit }, deps);
    expect(getWaitRow(world.db, 'tab')).toMatchObject({ attempts: 0, restart: null, armed: true });
  });
});

describe('while Frink runs and quits', () => {
  it('keeps when each open turn was last seen, every minute', async () => {
    const { world, deps, tab } = limitWaitWorld();
    await tab('tab');
    const turn = { messageId: 'a-tab', startedAt: NOW, running: true, asking: false };
    saveOpenTurn(world.db, 'tab', { ...turn, background: [DOCS] }, NOW);
    world.clock += MINUTE;
    await tickLimitWaits(deps, false);
    const seen = () => world.db.select().from(openTurns).get()?.seenAt;
    expect(seen()).toBe(NOW);
    await tickLimitWaits(deps);
    expect(seen()).toBe(NOW + MINUTE);
    saveOpenTurn(world.db, 'tab', null, world.clock);
    expect(seen()).toBeUndefined();
  });

  it('starts nothing once Frink has begun to quit', async () => {
    const setup = limitWaitWorld();
    await setup.tab('tab', { answer: CUT_SHORT });
    setup.open('tab');
    freezeOpenTurns();
    await relaunch(setup);
    expect(setup.world.sent).toEqual([]);
  });
});

describe("the chats of Frink's bot", () => {
  /** A job's chat with a turn that was cut short. */
  async function jobChat({ db }: ReturnType<typeof limitWaitWorld>['world']): Promise<string> {
    await db.insert(schema.claudeCodeCredentials).values({ id: 'login', type: 'claude-code' });
    const job = insertJob(db, {
      sourceKind: 'app',
      sourceId: 'stockroom',
      sourceName: 'Stockroom',
      key: 'phone-1',
      title: 'Post the blue phone',
      instructions: 'Post it.',
      data: null,
      apps: [],
      sites: [],
      files: [],
      createdAt: NOW,
      state: 'queued',
    });
    const { subChatId } = createJobChat(db, job, 'login');
    await updateSubChatMessages(db, subChatId, () => [
      { id: `p-${subChatId}`, role: 'user', parts: [{ type: 'text', text: 'Post it' }] },
      { id: `a-${subChatId}`, role: 'assistant', parts: CUT_SHORT },
    ]);
    return subChatId;
  }

  it('are never carried on, after a restart or a usage limit: a job is not done twice', async () => {
    const setup = limitWaitWorld();
    const { world, deps, open } = setup;
    const id = await jobChat(world);
    open(id);
    await relaunch(setup);
    expect(getWaitRow(world.db, id)).toBeUndefined();

    const limit = { resetsAt: NOW + HOUR };
    await settleWait({ subChatId: id, messageId: `a-${id}`, limit }, deps);
    expect(listWaits(deps, false)).toEqual([]);
    world.clock += 2 * HOUR;
    await tickLimitWaits(deps);
    await carryOn(id, false, deps);
    expect(world.sent).toEqual([]);
  });
});
