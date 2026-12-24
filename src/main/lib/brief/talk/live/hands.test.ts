import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildHiddenWakeMessage } from '../../../../../shared/lib/message-markers/hidden-wake-marker';
import type { MobileActivity } from '../../../../../shared/types/remote/mobile';
import * as traySources from '../../../../windows/tray/sources';
import * as database from '../../../db';
import {
  chats,
  claudeCodeCredentials,
  projects,
  subChatMessages,
  subChats,
} from '../../../db/schema';
import { freshDb, type TestDb } from '../../../db/test-utils/fresh-db';
import * as mobileChat from '../../../mobile/domain/chat';
import { mobileCallers } from '../../../mobile/domain/context';
import * as questions from '../../../mobile/domain/questions';
import * as steering from '../../../mobile/domain/steer';
import { listOpenTabs } from '../../gather';
import { readPoints, startReadPoints } from '../../read-points';
import { createHands } from './hands';
import { liveChats } from './sources';

let db: TestDb;
const hands = createHands(vi.fn());
const getDrivingTaskForSubChat = vi.fn();
const nothingLive = { permissions: [], questions: [], working: [], canApprove: true };
const tab = () => listOpenTabs(db)[0];
const isDoing = (activity: MobileActivity) =>
  vi.spyOn(mobileChat, 'subChatActivity').mockReturnValue(activity);
const question = (text: string) => ({
  question: text,
  header: 'Pick',
  options: [],
  multiSelect: false,
});

const asksOne = () =>
  vi.spyOn(questions, 'mobileQuestions').mockResolvedValue([
    {
      id: 'q',
      chatId: 'c',
      subChatId: 's',
      title: 'One thing',
      source: 'live',
      questions: [question('Delete it all?')],
    },
  ]);

beforeEach(() => {
  db = freshDb();
  vi.spyOn(database, 'getDatabase').mockReturnValue(db);
  vi.spyOn(traySources, 'readTrayLive').mockReturnValue(nothingLive);
  getDrivingTaskForSubChat.mockResolvedValue({ task: null, run: null });
  Object.assign(mobileCallers, { tasks: { getDrivingTaskForSubChat } });
  db.insert(claudeCodeCredentials)
    .values({ id: 'login', type: 'claude-code', isDefault: true })
    .run();
  db.insert(projects).values({ id: 'app', name: 'App', path: '/app' }).run();
  db.insert(chats)
    .values({ id: 'c', name: 'Payments', projectId: 'app', accountId: 'login' })
    .run();
  db.insert(subChats).values({ id: 's', chatId: 'c' }).run();
  const parts = [
    { type: 'text', text: 'First I looked around.' },
    { type: 'text', text: 'The tests pass now.' },
    { type: 'reasoning', text: 'They may want more.' },
  ];
  for (const [seq, message] of [
    { id: 'm0', role: 'user', parts: [{ type: 'text', text: 'Fix the tests.' }] },
    { id: 'm1', role: 'assistant', parts },
  ].entries())
    db.insert(subChatMessages)
      .values({ subChatId: 's', seq, message: JSON.stringify(message) })
      .run();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('what a chat can be told by voice', () => {
  it('sends to an idle chat, checking again as the message is saved', async () => {
    const send = vi.spyOn(mobileChat, 'sendMobileMessage').mockResolvedValue({ ok: true });
    await hands.message(tab(), 'Run them again', 'r1');
    const [message, extra] = send.mock.calls[0];
    expect(message).toEqual({
      chatId: 'c',
      subChatId: 's',
      requestId: 'r1',
      text: 'Run them again',
    });
    vi.spyOn(traySources, 'readTrayLive').mockReturnValue({
      ...nothingLive,
      permissions: [{ chatId: 'c', subChatId: 's', requestId: 'p1' }],
    });
    await expect(extra?.confirm?.()).rejects.toThrow(/asking for permission/);
  });

  it('steers a chat that is working, and says so when it cannot', async () => {
    isDoing('running');
    const send = vi.spyOn(mobileChat, 'sendMobileMessage').mockResolvedValue({ ok: true });
    const steer = vi
      .spyOn(steering, 'steerMobileMessage')
      .mockResolvedValueOnce({ outcome: 'delivered' })
      .mockResolvedValue({ outcome: 'not-delivered' });
    await hands.message(tab(), 'Use the cache', 'r1');
    await expect(hands.message(tab(), 'Use the cache', 'r2')).rejects.toThrow(/busy/);
    expect(steer).toHaveBeenCalledTimes(2);
    expect(send).not.toHaveBeenCalled();
  });

  it('refuses a Flow, several questions at once, and a chat whose login is gone', async () => {
    getDrivingTaskForSubChat.mockResolvedValue({ task: { id: 't' }, run: { id: 'run' } });
    await expect(hands.check(tab())).rejects.toThrow(/part of a Flow/);
    await expect(hands.checkStop(tab())).rejects.toThrow(/part of a Flow/);
    getDrivingTaskForSubChat.mockResolvedValue({ task: null, run: null });
    vi.spyOn(questions, 'mobileQuestions').mockResolvedValueOnce([
      {
        id: 'q',
        chatId: 'c',
        subChatId: 's',
        title: 'Two things',
        source: 'live',
        questions: [question('Which region?'), question('Which size?')],
      },
    ]);
    await expect(hands.check(tab())).rejects.toThrow(/several questions/);
    db.delete(claudeCodeCredentials).run();
    await expect(hands.check(tab())).rejects.toThrow(/login was removed/);
  });

  it('answers the one question a Flow asks, but writes it nothing else', async () => {
    getDrivingTaskForSubChat.mockResolvedValue({ task: { id: 't' }, run: { id: 'run' } });
    asksOne();
    expect(await hands.check(tab())).toMatchObject({ row: { title: 'Delete it all?' } });
    vi.spyOn(questions, 'mobileQuestions').mockResolvedValue([]);
    await expect(hands.message(tab(), 'Go ahead', 'r1')).rejects.toThrow(/part of a Flow/);
  });

  it('does not answer a question that was asked after the words were said', async () => {
    const send = vi.spyOn(mobileChat, 'sendMobileMessage').mockResolvedValue({ ok: true });
    asksOne();
    await expect(hands.message(tab(), 'Go ahead', 'r1')).rejects.toThrow(/question for you now/);
    expect(send).not.toHaveBeenCalled();
  });

  it('does not answer a question a chat ended on after the words were said', async () => {
    const send = vi.spyOn(mobileChat, 'sendMobileMessage').mockResolvedValue({ ok: true });
    const parts = [{ type: 'text', text: 'Done. Shall I delete the old table?' }];
    const message = JSON.stringify({ id: 'm2', role: 'assistant', parts });
    db.insert(subChatMessages).values({ subChatId: 's', seq: 2, message }).run();
    await expect(hands.message(tab(), 'Go ahead', 'r1')).rejects.toThrow(/question for you now/);
    expect(send).not.toHaveBeenCalled();
  });

  it('counts the reply a voice answer was for as read, once the answer is through', async () => {
    startReadPoints([]);
    const parts = [{ type: 'text', text: 'Done. Shall I delete the old table?' }];
    const message = JSON.stringify({ id: 'm2', role: 'assistant', parts });
    db.insert(subChatMessages).values({ subChatId: 's', seq: 2, message }).run();
    const entry = await hands.check(tab());
    if (!entry) throw new Error('The chat asked nothing');
    const send = vi.spyOn(mobileChat, 'sendMobileMessage');
    send.mockRejectedValueOnce(new Error('SQLITE_BUSY')).mockResolvedValue({ ok: true });
    await expect(hands.answer(entry, 'Yes', 'r1')).rejects.toThrow();
    expect(readPoints()).toEqual({});
    await hands.answer(entry, 'Yes', 'r2');
    expect(readPoints()).toMatchObject({ s: { messageId: 'm2' } });
  });

  it.each(['running', 'background'] as const)('stops a chat that is %s', async (activity) => {
    isDoing('idle');
    await expect(hands.stop(tab())).rejects.toThrow(/not working on anything/);
    isDoing(activity);
    const stop = vi.spyOn(mobileChat, 'stopMobileChat').mockResolvedValue({ ok: true });
    await hands.stop(tab());
    expect(stop).toHaveBeenCalledExactlyOnceWith({
      type: 'stopChat',
      chatId: 'c',
      subChatId: 's',
    });
  });

  it('starts a chat in a project, and uses it again when the first try could not be sent', async () => {
    const send = vi
      .spyOn(mobileChat, 'sendMobileMessage')
      .mockRejectedValueOnce(new Error('SQLITE_BUSY'))
      .mockResolvedValue({ ok: true });
    await hands.checkProject('app');
    await expect(hands.start('app', 'Fix the menu', 'r1')).rejects.toThrow();
    await hands.start('app', 'Fix the menu', 'r2');
    expect(send.mock.calls[1][0]).toMatchObject({ text: 'Fix the menu', requestId: 'r2' });
    expect(listOpenTabs(db)).toHaveLength(2);
  });
});

it('reads the last words of each side of a chat', () => {
  // Frink wrote this one itself, to wake the chat up.
  const parts = [{ type: 'text', text: buildHiddenWakeMessage('Carry on.') }];
  const message = JSON.stringify({ id: 'm2', role: 'user', parts });
  db.insert(subChatMessages).values({ subChatId: 's', seq: 2, message }).run();
  expect(liveChats.read('s')).toEqual({ person: 'Fix the tests.', reply: 'The tests pass now.' });
});
