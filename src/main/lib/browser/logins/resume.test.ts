import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { isHiddenWakeMessage } from '../../../../shared/lib/message-markers/hidden-wake-marker';
import { ChatBusyError } from '../../socket/execution/send-admission';
import { stub } from '../test-stub';
import type { BrowserPage, BrowserSession } from '../types';
import { closeRequest, isOpen, openRequest, takeGiven, watchRequests } from './requests';

const { sendMessage, answerJob, jobsIn, botScope } = vi.hoisted(() => ({
  sendMessage: vi.fn(),
  answerJob: vi.fn(),
  jobsIn: vi.fn(),
  botScope: vi.fn(),
}));
/* oxlint-disable anti-slop/no-module-mocking -- the whole app hangs off these: starting a turn for
   real needs an agent, the database and Electron */
vi.mock('../../socket/client', () => ({ sendMessage }));
vi.mock('../../bot', () => ({ answerJob }));
vi.mock('../../bot/store', () => ({ jobsIn }));
vi.mock('../../bot/scope', () => ({ botScope }));
vi.mock('../../db', () => ({ getDatabase: () => ({}) }));
vi.mock('../../db/repos/chats', () => ({ getChatById: async () => ({ projectId: 'project' }) }));
// The fake clock does not reach this module by itself.
vi.mock('node:timers/promises', () => ({
  setTimeout: (ms: number) => new Promise((done) => globalThis.setTimeout(done, ms)),
}));
/* oxlint-enable anti-slop/no-module-mocking */

import { loginsRouter } from '../../trpc/routers/logins';

const SITE = 'https://shop.example';
const asker = { chatId: 'chat', subChatId: 'sub', origin: SITE };
const login = { username: 'sam', password: 'made-up-1', save: false };
const caller = loginsRouter.createCaller({ getWindow: () => null });

/** An agent asks for a login and its popup opens; gives the popup's id. */
function ask(): string {
  const page = stub<BrowserPage>({ id: 'page' });
  const session = stub<BrowserSession>({ pages: [page], onState: () => () => undefined });
  const request = {
    askedBy: 'Your agent',
    host: 'shop.example',
    resembles: null,
    sendsTo: null,
    isLocal: false,
    isNew: false,
    replaces: false,
    asksUsername: true,
    hasFailed: false,
    canSave: true,
  };
  openRequest({ asker, session, page, sendsTo: SITE, request, unused: vi.fn() });
  let id = '';
  watchRequests((requests) => (id = requests.at(-1)?.id ?? id))();
  return id;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  botScope.mockReturnValue(undefined);
});
afterEach(() => {
  closeRequest(asker);
  takeGiven(asker);
  vi.useRealTimers();
});

it('starts an ordinary chat again once its turn is over, and says nothing of the login', async () => {
  sendMessage.mockRejectedValueOnce(new ChatBusyError()).mockImplementation(async () => {
    expect(takeGiven(asker)).toMatchObject({ username: 'sam', password: 'made-up-1' });
  });
  await caller.answer({ id: ask(), login });
  await vi.advanceTimersByTimeAsync(10_000);
  expect(sendMessage).toHaveBeenCalledTimes(2);
  const [message, options] = sendMessage.mock.calls[1] ?? [];
  expect(options).toEqual({ rejectIfBusy: true });
  expect(message).toMatchObject({ chatId: 'chat', subChatId: 'sub', projectId: 'project' });
  const [{ text }] = message.userMessage.parts;
  expect(text).toMatch('The login for shop.example is typed');
  expect(isHiddenWakeMessage(text)).toBe(true);
  expect(JSON.stringify(sendMessage.mock.calls)).not.toMatch(/made-up-1|sam/);
});

it('keeps trying a chat that is busy for as long as the login is kept', async () => {
  sendMessage.mockReset().mockRejectedValue(new ChatBusyError());
  await caller.answer({ id: ask(), login });
  await vi.advanceTimersByTimeAsync(5 * 60_000);
  sendMessage.mockReset().mockResolvedValue(undefined);
  await vi.advanceTimersByTimeAsync(2_000);
  expect(sendMessage).toHaveBeenCalledTimes(1);
  await caller.answer({ id: ask(), login });
  sendMessage.mockReset().mockRejectedValue(new ChatBusyError());
  await vi.advanceTimersByTimeAsync(11 * 60_000);
  sendMessage.mockClear();
  await vi.advanceTimersByTimeAsync(10_000);
  expect(sendMessage).not.toHaveBeenCalled();
});

it('answers the job when it was the bot that asked, once it waits for the login', async () => {
  botScope.mockReturnValue({});
  const waits = { id: 'job', chatId: 'chat' };
  jobsIn
    .mockReturnValueOnce([])
    .mockReturnValueOnce([{ ...waits, ask: 'question' }])
    .mockReturnValue([{ ...waits, ask: 'sign_in' }]);
  await caller.answer({ id: ask(), login });
  await vi.advanceTimersByTimeAsync(2_000);
  expect(answerJob).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1_000);
  expect(answerJob.mock.calls).toEqual([
    ['job', expect.stringMatching(/^The login for shop.example/)],
  ]);
  expect(sendMessage).not.toHaveBeenCalled();
});

it('starts nobody when the agent still waited and took the login', async () => {
  await caller.answer({ id: ask(), login });
  takeGiven(asker);
  await vi.advanceTimersByTimeAsync(10_000);
  expect(sendMessage).not.toHaveBeenCalled();
});

it('starts nobody on "Not now", and refuses an answer nobody asked for', async () => {
  const id = ask();
  await caller.answer({ id, login: null });
  await vi.advanceTimersByTimeAsync(10_000);
  expect(isOpen(asker)).toBe(false);
  expect(sendMessage).not.toHaveBeenCalled();
  await expect(caller.answer({ id, login })).rejects.toThrow(/Nobody needs this login/);
});
