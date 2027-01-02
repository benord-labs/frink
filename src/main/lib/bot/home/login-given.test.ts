import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { answerRequest, openRequest, watchRequests } from '../../browser/logins/requests';
import { resumeAsker } from '../../browser/logins/resume';
import type { BrowserPage, BrowserSession } from '../../browser/types';
import { stub } from '../../browser/test-stub';
import * as database from '../../db';
import { appendUserMessage } from '../../db/repos/sub-chats';
import * as client from '../../socket/client';
import { botRouter } from '../../trpc/routers/bot';
import { startBot, stopBot } from '..';
import { TestHost } from '../test-host';
import { noteShown, saidSince } from './consent';
import { limitForTurn } from './given';
import { setHomeTools } from './registry';

let host: TestHost;

beforeEach(async () => {
  host = new TestHost();
  vi.spyOn(database, 'getDatabase').mockImplementation(() => host.db);
  vi.spyOn(client, 'sendMessage').mockImplementation(async ({ subChatId, userMessage }) => {
    await appendUserMessage(host.db, subChatId, userMessage);
  });
  await startBot();
});
afterEach(async () => {
  await stopBot();
  setHomeTools(null);
  vi.restoreAllMocks();
});

it('a login typed in the popup is no yes, and lifts no limit on what an app handed over', async () => {
  const { chatId, subChatId } = await botRouter.createCaller({ getWindow: () => null }).home();
  await host.say('hello');
  noteShown('spend-money');
  const parts = [{ type: 'text', text: 'Post the lamp.' }];
  const metadata = { source: 'handed-over' };
  await appendUserMessage(host.db, subChatId, { id: 'app', role: 'user', parts, metadata });
  expect(limitForTurn({ chatId, subChatId })).not.toBeNull();

  const asker = { chatId, subChatId, origin: 'https://shop.example' };
  const page = stub<BrowserPage>({ id: 'page' });
  const session = stub<BrowserSession>({ pages: [page], onState: () => () => undefined });
  const request = {
    askedBy: 'Pip',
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
  openRequest({ asker, session, page, sendsTo: asker.origin, request, unused: () => undefined });
  let id = '';
  watchRequests(([one]) => (id = one?.id ?? id))();
  answerRequest(id, { username: 'sam', password: 'made-up-1', save: false });
  await resumeAsker(asker);

  expect(client.sendMessage).toHaveBeenCalledTimes(1);
  expect(saidSince('spend-money')).toEqual(['Post the lamp.']);
  expect(limitForTurn({ chatId, subChatId })).not.toBeNull();
});
