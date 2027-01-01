import { afterEach, beforeEach, expect, it } from 'vitest';
import { resetAppRunnerForTests } from '../../apps/runner';
import { botRouter } from '../../trpc/routers/bot';
import { retryJob, startBot, stopBot } from '..';
import { setHomeTools, tellBot } from '../home/registry';
import { checkRoutines, saveRoutine } from '../routines';
import * as store from '../store';
import { TestHost } from '../test-host';

const caller = botRouter.createCaller({ getWindow: () => null });
const MINUTE_MS = 60_000;

let host: TestHost;
let start: number;

beforeEach(async () => {
  host = new TestHost();
  start = host.now;
  await startBot();
});

afterEach(async () => {
  await stopBot();
  setHomeTools(null);
  resetAppRunnerForTests();
});

/** The clock is set to so many minutes after the test began. */
const goTo = (minutes: number): void => {
  host.now = start + minutes * MINUTE_MS;
  checkRoutines();
};
const remind = (name: string, minutes: number) =>
  saveRoutine({
    name,
    instructions: name,
    when: { kind: 'once', at: start + minutes * MINUTE_MS },
    sites: [],
    appIds: [],
    isReminder: true,
  });
/** For each thing told, the minute it was seen and the minute the owner next wrote. */
const known = () => {
  const minute = (at: number | null) => at && (at - start) / MINUTE_MS;
  return Object.fromEntries(
    store
      .shownJobs(host.db)
      .map(({ title, seenAt, wroteAt }) => [title, [minute(seenAt), minute(wroteAt)]]),
  );
};

it('keeps when each thing told was first seen, and when the owner wrote next', async () => {
  const { subChatId } = await caller.home();
  const writes = (text: string, metadata?: { limitCarryOn: boolean }) =>
    tellBot(subChatId, { id: text, role: 'user', parts: [{ type: 'text', text }], metadata });
  remind('Bank', 10);
  remind('Dentist', 30);

  goTo(10);
  writes('About something else');
  expect(known()).toEqual({ Bank: [null, null] });
  goTo(15);
  await caller.seen();
  goTo(20);
  await caller.seen();
  writes('Go on', { limitCarryOn: true });
  expect(known()).toEqual({ Bank: [15, null] });
  goTo(21);
  writes('Thanks, done');
  goTo(30);
  goTo(40);
  await caller.seen();
  goTo(50);
  writes('Move it to Friday');
  expect(known()).toEqual({ Bank: [15, 21], Dentist: [40, 50] });
});

it('does not take what was told before it kept this for seen just now', async () => {
  remind('Bank', 10);
  goTo(10);
  await caller.seen();
  const [{ id }] = store.shownJobs(host.db);
  store.moveJob(host.db, id, ['done'], { seenAt: null });
  goTo(20);
  await caller.seen();
  expect(known()).toEqual({ Bank: [null, null] });
});

it('starts anew for a job that is tried again', async () => {
  const { subChatId } = await caller.home();
  remind('Bank', 10);
  goTo(10);
  const [{ id }] = store.shownJobs(host.db);
  store.moveJob(host.db, id, ['done'], { state: 'failed' });
  goTo(15);
  await caller.seen();
  tellBot(subChatId, { id: 'm', role: 'user', parts: [{ type: 'text', text: 'Hm' }] });
  expect(known()).toEqual({ Bank: [15, 15] });
  retryJob(id);
  const endedAt = start + 60 * MINUTE_MS;
  store.moveJob(host.db, id, ['queued', 'running', 'failed'], { state: 'done', endedAt });
  goTo(90);
  await caller.seen();
  expect(known()).toEqual({ Bank: [90, null] });
});

it('still tells of what the bot set for itself, once two were seen before it kept this', async () => {
  const own = (name: string, minutes: number) => {
    const when = { kind: 'once', at: start + minutes * MINUTE_MS } as const;
    const input = { name, instructions: name, when, sites: [], appIds: [], isReminder: true };
    saveRoutine(input, { own: {}, note: null });
    goTo(minutes);
  };
  own('Bank', 10);
  own('Dentist', 20);
  await caller.seen();
  for (const { id } of store.shownJobs(host.db))
    store.moveJob(host.db, id, ['done'], { seenAt: null });
  own('Parcel', 30);
  expect(Object.keys(known())).toContain('Parcel');
});
