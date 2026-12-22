import { afterEach, describe, expect, it, vi } from 'vitest';
import * as database from '../db';
import * as client from '../socket/client';
import { limitWaitWorld, MINUTE, WORKED } from './test-fixtures';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('startLimitWaitLoop', () => {
  // No BrowserWindow exists here: the loop has only the database and the in-process send.
  it('carries a due chat on with no window open, but not in the first minute after launch', async () => {
    const { world, tab } = limitWaitWorld();
    vi.spyOn(database, 'getDatabase').mockReturnValue(world.db);
    vi.spyOn(client, 'broadcastToRenderer').mockReturnValue();
    const send = vi.spyOn(client, 'sendMessage').mockResolvedValue();
    // Loaded after the spies: its wiring takes the database handle once, at load.
    const { settleLimitWait, startLimitWaitLoop } = await import('.');
    vi.useFakeTimers();
    await tab('tab', { answer: WORKED });
    const resetsAt = Date.now() + 2 * MINUTE;
    await settleLimitWait({ subChatId: 'tab', messageId: 'a-tab', limit: { resetsAt } });
    vi.setSystemTime(resetsAt + 2 * MINUTE);

    startLimitWaitLoop(() => {});
    await vi.advanceTimersByTimeAsync(MINUTE - 1);
    expect(send).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(send.mock.calls.map(([payload]) => payload.subChatId)).toEqual(['tab']);
  });
});
