import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as database from '../db';
import * as workActivity from '../power/work-activity';
import * as client from '../socket/client';
import { limitWaitWorld, MINUTE, WORKED } from './test-fixtures';

/** The feature as Frink wires it, on a test database. Loaded after the spies: its wiring takes the
 * database handle once, at load, so both tests share one running loop. */
async function wired() {
  const { world, tab } = limitWaitWorld();
  vi.spyOn(database, 'getDatabase').mockReturnValue(world.db);
  vi.spyOn(client, 'broadcastToRenderer').mockReturnValue();
  const send = vi.spyOn(client, 'sendMessage').mockResolvedValue();
  const awake = vi.spyOn(workActivity, 'reportWork').mockReturnValue();
  const limitWaits = await import('.');
  vi.useFakeTimers();
  await tab('tab', { answer: WORKED });
  return { send, awake, ...limitWaits };
}

describe('startLimitWaitLoop', () => {
  let app: Awaited<ReturnType<typeof wired>>;
  beforeAll(async () => {
    app = await wired();
  });
  afterAll(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  // No BrowserWindow exists here: the loop has only the database and the in-process send.
  it('carries a due chat on with no window open, but not in the first minute after launch', async () => {
    const { send, settleLimitWait, startLimitWaitLoop } = app;
    const resetsAt = Date.now() + 2 * MINUTE;
    await settleLimitWait({ subChatId: 'tab', messageId: 'a-tab', limit: { resetsAt } });
    vi.setSystemTime(resetsAt + 2 * MINUTE);

    startLimitWaitLoop(() => {});
    await vi.advanceTimersByTimeAsync(MINUTE - 1);
    expect(send).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(send.mock.calls.map(([payload]) => payload.subChatId)).toEqual(['tab']);
  });

  it('holds the computer awake, or lets it sleep, as soon as the person changes their mind', async () => {
    const { awake, armLimitWait, saveCarryOnSetting, settleLimitWait } = app;
    const resetsAt = Date.now() + 60 * MINUTE;
    await settleLimitWait({ subChatId: 'tab', messageId: 'a-tab', limit: { resetsAt } });
    const held = [() => {}, () => armLimitWait('tab', false), () => armLimitWait('tab', true)]
      .concat(
        () => saveCarryOnSetting(false),
        () => saveCarryOnSetting(true),
      )
      .map((change) => {
        change();
        return awake.mock.lastCall;
      });
    expect(held.map((call) => call?.[1])).toEqual([true, false, true, false, true]);
  });
});
