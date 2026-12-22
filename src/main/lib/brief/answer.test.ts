import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BRIEF_UNDO_MS } from '../../../shared/types/brief';
import { pendingToolApprovals } from '../claude/ask-user-question-approval';
import * as database from '../db';
import { chats, claudeCodeCredentials, subChatMessages, subChats, tasks } from '../db/schema';
import { freshDb, type TestDb } from '../db/test-utils/fresh-db';
import * as mobileChat from '../mobile/domain/chat';
import * as context from '../mobile/domain/context';
import { MobileApiError } from '../mobile/domain/errors';
import * as mobilePlan from '../mobile/domain/plan';
import { assertCurrent, createBriefAnswers, deliverAnswer } from './answer';
import { APPROVE_PLAN, type GatheredRow, questionKey } from './gather';
import { hashText } from './store';

const ASK = 'Want me to open the pull request?';
const reply = { messageId: 'm1', textHash: hashText(ASK) };
const entry: GatheredRow = {
  row: {
    key: 'ask:s',
    kind: 'ask',
    chatId: 'c',
    subChatId: 's',
    chat: 'Chat',
    project: null,
    title: ASK,
    why: null,
    options: [],
    since: 0,
    reply,
    target: { chatId: 'c', subChatId: 's' },
  },
  action: { kind: 'send' },
  taskId: null,
};
const input = { rowKey: 'ask:s', reply, text: 'Yes' };

afterEach(() => {
  pendingToolApprovals.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('createBriefAnswers', () => {
  const check = vi.fn();
  const deliver = vi.fn();
  const changed = vi.fn();
  const notSent = vi.fn();
  const create = () => createBriefAnswers({ check, deliver, changed, notSent });

  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetAllMocks();
  });

  it('holds an answer for the undo time, then sends it', async () => {
    const answers = create();
    expect(await answers.answer(entry, input)).toMatchObject({ state: 'held', text: 'Yes' });
    await vi.advanceTimersByTimeAsync(BRIEF_UNDO_MS - 1);
    expect(deliver).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(deliver).toHaveBeenCalledExactlyOnceWith(entry, 'Yes', expect.any(String));
    expect(answers.list()).toMatchObject([{ state: 'sent' }]);
  });

  it('never sends an undone answer, and says so when it is too late to undo', async () => {
    const answers = create();
    const first = await answers.answer(entry, input);
    expect(answers.undo(first.id)).toMatchObject({ state: 'undone', text: 'Yes' });
    await vi.advanceTimersByTimeAsync(BRIEF_UNDO_MS);
    expect(deliver).not.toHaveBeenCalled();

    const second = await answers.answer(entry, input);
    await vi.advanceTimersByTimeAsync(BRIEF_UNDO_MS);
    expect(answers.undo(second.id)).toBeNull();
  });

  it('sends only the newest answer to a row', async () => {
    const answers = create();
    await answers.answer(entry, input);
    await answers.answer(entry, { ...input, text: 'No' });
    await vi.advanceTimersByTimeAsync(BRIEF_UNDO_MS);
    expect(deliver).toHaveBeenCalledExactlyOnceWith(entry, 'No', expect.any(String));
    expect(answers.list()).toHaveLength(1);
  });

  it('gives a refused answer back with its words and a plain reason', async () => {
    const answers = create();
    deliver.mockRejectedValueOnce(new MobileApiError(409, 'This chat is already running.'));
    await answers.answer(entry, input);
    await vi.advanceTimersByTimeAsync(BRIEF_UNDO_MS);
    expect(answers.list()).toMatchObject([
      { state: 'refused', text: 'Yes', reason: 'This chat is already running.' },
    ]);
    expect(notSent).toHaveBeenCalledExactlyOnceWith('Chat', 'This chat is already running.');

    deliver.mockRejectedValueOnce(new Error('SQLITE_BUSY'));
    await answers.answer(entry, input);
    await vi.advanceTimersByTimeAsync(BRIEF_UNDO_MS);
    expect(answers.list()[0]?.reason).toMatch(/^This could not be sent/);
  });

  it('refuses at once an answer to words the row no longer shows', async () => {
    const answers = create();
    const stale = { ...input, reply: { messageId: 'm0', textHash: 'x' } };
    for (const answered of [answers.answer(entry, stale), answers.answer(undefined, input)])
      expect(await answered).toMatchObject({ state: 'refused' });
    await vi.advanceTimersByTimeAsync(BRIEF_UNDO_MS);
    expect(deliver).not.toHaveBeenCalled();
  });
});

describe('an answer against its chat', () => {
  let db: TestDb;
  const say = (seq: number, id: string, text: string) => {
    const message = JSON.stringify({ id, role: 'assistant', parts: [{ type: 'text', text }] });
    db.insert(subChatMessages)
      .values({ subChatId: 's', seq, message })
      .onConflictDoUpdate({
        target: [subChatMessages.subChatId, subChatMessages.seq],
        set: { message },
      })
      .run();
  };

  beforeEach(() => {
    db = freshDb();
    vi.spyOn(database, 'getDatabase').mockReturnValue(db);
    db.insert(claudeCodeCredentials).values({ id: 'login', type: 'claude-code' }).run();
    db.insert(chats).values({ id: 'c', accountId: 'login' }).run();
    db.insert(subChats).values({ id: 's', chatId: 'c' }).run();
    say(0, 'm1', ASK);
  });

  it('passes while the reply on screen is the newest', async () => {
    await expect(assertCurrent(entry)).resolves.toBeUndefined();
  });

  it('refuses after a new reply, or more words in the same one', async () => {
    say(1, 'm2', ASK);
    await expect(assertCurrent(entry)).rejects.toThrow(/moved on/);
    db.delete(subChatMessages).run();
    say(0, 'm1', 'It is merged now.');
    await expect(assertCurrent(entry)).rejects.toThrow(/moved on/);
  });

  it('refuses when the chat’s login is gone', async () => {
    db.delete(claudeCodeCredentials).run();
    await expect(assertCurrent(entry)).rejects.toThrow(/login was removed/);
  });

  it('sends to a plain chat with no window open, checking again inside the send', async () => {
    vi.spyOn(context, 'executionReady').mockReturnValue(false);
    const send = vi.spyOn(mobileChat, 'sendMobileMessage').mockResolvedValue({ ok: true });
    const showFrink = vi.fn();
    await deliverAnswer(entry, 'Yes', 'r1', showFrink);

    expect(showFrink).not.toHaveBeenCalled();
    const [message, extra] = send.mock.calls[0] ?? [];
    expect(message).toEqual({ chatId: 'c', subChatId: 's', requestId: 'r1', text: 'Yes' });
    say(1, 'm2', 'Something newer.');
    await expect(extra?.confirm?.()).rejects.toThrow(/moved on/);
  });

  it('opens Frink first for a chat a task drives', async () => {
    db.insert(tasks)
      .values({ id: 't', description: 'Step', source: 'manual', status: 'needs_attention' })
      .run();
    let ready = false;
    vi.spyOn(context, 'executionReady').mockImplementation(() => ready);
    const send = vi.spyOn(mobileChat, 'sendMobileMessage').mockResolvedValue({ ok: true });
    const showFrink = vi.fn(() => {
      ready = true;
    });
    await deliverAnswer({ ...entry, taskId: 't' }, 'Yes', 'r1', showFrink);
    expect(showFrink).toHaveBeenCalledExactlyOnceWith(entry.row.target);
    expect(send).toHaveBeenCalledOnce();
  });

  it('approves a plan only when told to, and sends anything else as changes', async () => {
    const plan: GatheredRow = { ...entry, action: { kind: 'plan', planId: 'p1' } };
    const approve = vi.spyOn(mobilePlan, 'approveMobilePlan').mockResolvedValue({ ok: true });
    const send = vi.spyOn(mobileChat, 'sendMobileMessage').mockResolvedValue({ ok: true });
    await deliverAnswer(plan, 'Approve but skip the tests', 'r1', vi.fn());
    expect(approve).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledOnce();
    await deliverAnswer(plan, APPROVE_PLAN, 'r2', vi.fn());
    expect(approve.mock.calls[0]?.[0]).toMatchObject({ planId: 'p1', requestId: 'r2' });
    expect(send).toHaveBeenCalledOnce();
  });

  it('answers a live question once, and never one asked after it', async () => {
    vi.spyOn(context, 'executionReady').mockReturnValue(true);
    const question = {
      question: 'Which region?',
      header: 'Region',
      options: [],
      multiSelect: false,
    };
    const hold = { chatId: 'c', subChatId: 's', questions: [question], resolve: () => true };
    const answerQuestion = vi
      .spyOn(mobileChat, 'answerMobileQuestion')
      .mockResolvedValue({ ok: true });
    pendingToolApprovals.set('q1', hold);
    const pending = {
      id: 'q1',
      source: 'live' as const,
      chatId: 'c',
      subChatId: 's',
      title: 'Region',
      questions: [question],
    };
    const asked: GatheredRow = {
      ...entry,
      row: { ...entry.row, kind: 'question', reply: questionKey(pending) },
      action: { kind: 'question', pending },
    };
    await deliverAnswer(asked, 'London', 'r1', vi.fn());
    expect(answerQuestion.mock.calls[0]?.[0]).toMatchObject({
      id: 'q1',
      source: 'live',
      answers: { 'Which region?': 'London' },
    });

    pendingToolApprovals.clear();
    pendingToolApprovals.set('q2', hold);
    await expect(deliverAnswer(asked, 'London', 'r2', vi.fn())).rejects.toThrow(/already closed/);
    expect(answerQuestion).toHaveBeenCalledOnce();
  });
});
