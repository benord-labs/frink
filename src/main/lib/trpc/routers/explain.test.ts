import { EventEmitter } from 'node:events';
import type { WebContents } from 'electron';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as credentials from '../../credentials';
import * as database from '../../db';
import { freshDb } from '../../db/test-utils/fresh-db';
import { explainRouter, explainTo } from './explain';

beforeEach(() => {
  vi.spyOn(database, 'getDatabase').mockReturnValue(freshDb());
  // A login that is never found, so only cancelling can end the question.
  vi.spyOn(credentials, 'getDefaultCredentialForType').mockReturnValue(new Promise(() => {}));
});
afterEach(() => vi.restoreAllMocks());

it.each([
  ['panel', () => explainRouter.createCaller({ getWindow: () => null }).cancel({ id: 'a' })],
  ['window', (asking: EventEmitter) => asking.emit('destroyed')],
])('stops explaining when its %s closes', async (_what, close) => {
  // SAFETY: only this window's events are used, and any emitter can send those.
  const asking = new EventEmitter() as WebContents;
  const result = explainTo(asking, {
    id: 'a',
    chatId: 'chat-1',
    selected: 'the lock file',
    reply: 'I deleted the lock file.',
    answering: null,
    earlierReplies: [],
    explained: [],
    followUp: null,
  });
  expect(asking.listenerCount('destroyed')).toBe(1);

  await close(asking);

  expect(await result).toEqual({ status: 'failed', login: null });
  expect(asking.listenerCount('destroyed')).toBe(0);
});
