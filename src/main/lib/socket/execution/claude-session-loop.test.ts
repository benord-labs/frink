import type { Query, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import log from 'electron-log';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';
import { getRuntimeTopologySnapshot } from '../../diagnostics/provider-topology';
import {
  __resetSessionsForTest,
  claimRetainedSession,
  endSession,
  createSession,
  getSession,
  isPumpAdoptRefusedError,
  releaseLeftoverSession,
  retainSession,
} from '../claude-session-registry';
import {
  __resetSubagentTaskStatusForTest,
  setSubagentTaskPublisher,
} from '../streaming/subagent-task-status';
import { armIdle, runTurn } from './claude-session-loop';
import { adoptSelfStartedTurn } from './claude-session/self-started-turn';
import type { WakePumpCallbacks } from './wake-pump-types';

// Replaced wholesale, not spread over the original: `sentry/init` imports `electron`, which cannot
// be loaded under vitest at all.
const captureMainMessage = vi.hoisted(() => vi.fn());
vi.mock('../../sentry/init', () => ({ captureMainException: vi.fn(), captureMainMessage }));

const msg = (type: string, extra: Record<string, unknown> = {}): SDKMessage =>
  ({ type, ...extra }) as unknown as SDKMessage;
const resultMsg = (): SDKMessage => msg('result', { subtype: 'success', session_id: 's' });

const userTurn = (text: string): SDKUserMessage =>
  ({
    type: 'user',
    message: { role: 'user', content: [{ type: 'text', text }] },
    parent_tool_use_id: null,
    session_id: '',
  }) as unknown as SDKUserMessage;

/** A `Query` the test feeds live, counting how many times the stream was actually pulled. */
function channelQuery(): {
  query: Query;
  emit: (m: SDKMessage) => void;
  end: () => void;
  reads: () => number;
} {
  const buffer: SDKMessage[] = [];
  let wake: (() => void) | null = null;
  let ended = false;
  let reads = 0;
  const release = (): void => {
    wake?.();
    wake = null;
  };
  async function* gen(): AsyncGenerator<SDKMessage, void> {
    while (true) {
      while (buffer.length > 0) yield buffer.shift() as SDKMessage;
      if (ended) return;
      await new Promise<void>((resolve) => {
        wake = resolve;
      });
    }
  }
  const stream = gen();
  const query = {
    next: () => {
      reads += 1;
      return stream.next();
    },
    // Ending the iterator kills the CLI, and its stream finishes with it — the lever both the
    // post-EOF reap and an explicit stop reach for once stdin is already closed.
    return: async () => {
      ended = true;
      release();
      return { done: true, value: undefined };
    },
    close: vi.fn(() => {
      ended = true;
      release();
    }),
  } as unknown as Query;
  return {
    query,
    emit: (m) => {
      buffer.push(m);
      release();
    },
    end: () => {
      ended = true;
      release();
    },
    reads: () => reads,
  };
}

type BurstLog = { starts: number; ends: number; waitOvers: number };
const newLog = (): BurstLog => ({ starts: 0, ends: 0, waitOvers: 0 });
const wakeCallbacks = (log: BurstLog, isWorkFinished = () => false): WakePumpCallbacks => ({
  onBurstStart: () => {
    log.starts += 1;
  },
  onMessage: () => {},
  onBurstEnd: () => {
    log.ends += 1;
  },
  onWaitOver: () => {
    log.waitOvers += 1;
  },
  isWorkFinished,
});

const ambient = (): SDKMessage => msg('system', { subtype: 'task_progress' });

describe('the session-lifetime reader', () => {
  beforeEach(() => {
    __resetSessionsForTest();
    __resetSubagentTaskStatusForTest();
    captureMainMessage.mockClear();
  });

  it('pulls nothing from the stream until a turn or a wake arming registers', async () => {
    const ch = channelQuery();
    const session = createSession('gap', () => ch.query);
    await new Promise((r) => setTimeout(r, 0));

    // The generator's own backpressure is the buffer between registrations: a frame the CLI writes
    // here waits in it, exactly as it did when each turn brought its own reader.
    expect(ch.reads()).toBe(0);

    const turn = runTurn(session, userTurn('hi'), () => {});
    await vi.waitFor(() => expect(ch.reads()).toBeGreaterThan(0));
    ch.emit(resultMsg());
    await turn;
  });

  it('resolves a turn only after its boundary frame has been handled', async () => {
    const ch = channelQuery();
    const session = createSession('boundary-order', () => ch.query);
    const order: string[] = [];

    const turn = runTurn(session, userTurn('hi'), async (m) => {
      if (m.type !== 'result') return;
      // The real sink persists and backfills here; resolving the caller first would let the
      // post-turn pipeline race the final chunk.
      await new Promise((r) => setTimeout(r, 5));
      order.push('handler');
    });
    ch.emit(resultMsg());
    await turn;
    order.push('caller');

    expect(order).toEqual(['handler', 'caller']);
  });

  it('owns the busy span of a turn: set on registration, cleared before the caller resumes', async () => {
    const ch = channelQuery();
    const session = createSession('busy-turn', () => ch.query);
    const busyDuringTurn: boolean[] = [];

    const turn = runTurn(session, userTurn('hi'), () => {
      busyDuringTurn.push(session.busy);
    });
    // Synchronous, because the executor's superseded-sibling check and runTurn's re-entry guard both
    // read it without awaiting anything first.
    expect(session.busy).toBe(true);
    const settled = session.turnSettled;
    expect(settled).not.toBeNull();

    ch.emit(msg('assistant'));
    ch.emit(resultMsg());
    await turn;

    expect(busyDuringTurn).toEqual([true, true]);
    expect(session.busy).toBe(false);
    // The executor's leftover branch waits on this handle before deciding the session is free.
    await settled;
    expect(session.turnSettled).toBeNull();
  });

  it('owns the busy span of a wake arming until the arming itself ends', async () => {
    const ch = channelQuery();
    const session = createSession('busy-arming', () => ch.query);
    const log = newLog();
    const arming = armIdle(session, wakeCallbacks(log));
    expect(session.busy).toBe(true);

    ch.emit(msg('assistant'));
    ch.emit(resultMsg());
    await vi.waitFor(() => expect(log.ends).toBe(1));
    expect(session.busy).toBe(true); // a finished burst is not a finished wait

    ch.end();
    expect((await arming.done).reason).toBe('stream-ended');
    expect(session.busy).toBe(false);
    expect(session.turnSettled).toBeNull();
  });

  it('lets a turn take a live arming over: the arming settles, the reader carries on', async () => {
    const ch = channelQuery();
    const session = createSession('takeover', () => ch.query);
    const log = newLog();
    const arming = armIdle(session, wakeCallbacks(log));

    const adopted: string[] = [];
    const taken = arming.startTurn(userTurn('follow-up'), (m) => {
      adopted.push(m.type);
    });
    ch.emit(msg('assistant'));
    ch.emit(resultMsg());
    await taken;

    // The hold this arming belongs to settles here — the loop, however, is still reading.
    expect(await arming.done).toEqual({ reason: 'turn-taken-over' });
    expect(adopted).toEqual(['assistant', 'result']);
    expect(log.starts).toBe(0); // nothing was attributed to a wake burst

    const next: string[] = [];
    const second = runTurn(session, userTurn('again'), (m) => {
      next.push(m.type);
    });
    ch.emit(resultMsg());
    await second;
    expect(next).toEqual(['result']);
  });

  it('rejects a turn whose own result failed, with the error the one-shot SDK throws', async () => {
    const ch = channelQuery();
    const session = createSession('failed-boundary', () => ch.query);
    const turn = runTurn(session, userTurn('hi'), () => {});
    ch.emit(msg('result', { subtype: 'error_during_execution', is_error: true, errors: ['gone'] }));

    await expect(turn).rejects.toThrow('Claude Code returned an error result: gone');
    expect(session.busy).toBe(false);
  });

  it('ends a taken-over arming as a turn error when the adopted turn fails', async () => {
    const ch = channelQuery();
    const session = createSession('failed-takeover', () => ch.query);
    const arming = armIdle(session, wakeCallbacks(newLog()));
    const taken = arming.startTurn(userTurn('follow-up'), () => {});
    ch.emit(msg('result', { subtype: 'error_max_turns', is_error: true, errors: [] }));

    await expect(taken).rejects.toThrow('error_max_turns');
    expect((await arming.done).reason).toBe('turn-error');
  });

  it('does not fail a turn on a harness turn’s error result ahead of its own success', async () => {
    const ch = channelQuery();
    const session = createSession('harness-error', () => ch.query);
    const seen: string[] = [];
    const turn = runTurn(session, userTurn('hi'), (m) => {
      seen.push(m.type);
    });
    ch.emit(
      msg('result', {
        subtype: 'error_during_execution',
        is_error: true,
        errors: ['harness'],
        origin: { kind: 'task-notification' },
      }),
    );
    ch.emit(resultMsg());

    await expect(turn).resolves.toBeUndefined();
    expect(seen).toEqual(['result', 'result']);
  });

  it('refuses to adopt an arming that a sink error already ended, before any preparation runs', async () => {
    const ch = channelQuery();
    const session = createSession('sink-error-adopt', () => ch.query);
    const arming = armIdle(session, {
      onBurstStart: () => {
        throw new Error('burst bookkeeping failed');
      },
      onMessage: () => {},
      onBurstEnd: () => {},
      onWaitOver: () => {},
      isWorkFinished: () => false,
    });

    ch.emit(msg('assistant'));
    expect((await arming.done).reason).toBe('sink-error');
    // The live registration is gone but the reader survives — exactly the window where a
    // session-level dispatch would mistake this dead adoption target for a fresh turn.
    expect(session.busy).toBe(false);

    const beforePush = vi.fn();
    const rejection = await arming
      .startTurn(userTurn('adopt me'), () => {}, beforePush)
      .catch((err) => err);
    expect(isPumpAdoptRefusedError(rejection)).toBe(true);
    expect(beforePush).not.toHaveBeenCalled();
  });

  it('releases a parked reader on reset, so a later turn fails loudly instead of hanging', async () => {
    const ch = channelQuery();
    const session = createSession('teardown', () => ch.query);

    __resetSessionsForTest();
    await new Promise((r) => setTimeout(r, 0));

    const rejection = await runTurn(session, userTurn('late'), () => {}).catch((err) => err);
    // Marked adopt-refused: with no reader, the caller's recovery is a fresh session.
    expect(isPumpAdoptRefusedError(rejection)).toBe(true);
  });

  it('settles a wake arming at once when the reader has already gone', async () => {
    const ch = channelQuery();
    const session = createSession('arm-after-teardown', () => ch.query);

    __resetSessionsForTest();
    await new Promise((r) => setTimeout(r, 0));

    const arming = armIdle(session, wakeCallbacks(newLog()));
    // Left registered, this arming would never see a frame, so the hold behind it would hold its
    // flow lease and runtime slot until the process restarted.
    expect(await arming.done).toEqual({ reason: 'stream-ended' });
    expect(session.busy).toBe(false);
  });

  it('logs one turn-timing line per pushed turn, never for a wake burst', async () => {
    const info = vi.spyOn(log, 'info');
    const ch = channelQuery();
    const session = createSession('timing', () => ch.query);
    const fresh = runTurn(session, userTurn('go'), () => {});
    ch.emit(msg('system', { subtype: 'init' }));
    ch.emit(msg('stream_event', { event: { type: 'content_block_delta' } }));
    ch.emit(resultMsg());
    await fresh;

    const arming = armIdle(session, wakeCallbacks(newLog()));
    ch.emit(msg('system', { subtype: 'task_notification' }));
    ch.emit(resultMsg());
    await new Promise((r) => setTimeout(r, 0));
    const adopted = arming.startTurn(userTurn('more'), () => {});
    ch.emit(resultMsg());
    await adopted;

    const lines = info.mock.calls.map(([line]) => String(line)).filter((l) => l.includes('timing'));
    info.mockRestore();
    expect(lines).toEqual([
      expect.stringMatching(
        /^\[Claude Session\] turn-timing sub=timing path=fresh spawnToInitMs=\d+ pushToInitMs=\d+ pushToFirstTokenMs=\d+ initFrame=yes$/,
      ),
      expect.stringMatching(
        /path=adopted spawnToInitMs=na pushToInitMs=na pushToFirstTokenMs=na initFrame=no$/,
      ),
    ]);
  });

  it('logs no turn-timing line for a turn whose push failed', async () => {
    const info = vi.spyOn(log, 'info');
    const session = createSession('unpushed', () => channelQuery().query);
    session.queue.close();
    await expect(runTurn(session, userTurn('go'), () => {})).rejects.toThrow('push after close');
    const lines = info.mock.calls.map(([line]) => String(line)).filter((l) => l.includes('timing'));
    info.mockRestore();
    expect(lines).toEqual([]);
  });
});

/** What the CLI streams after the main reply's `result` while one backgrounded Agent works: the
 * subagent's own frames, a notification for the subagent's own Bash call, and stream noise. */
const backgroundSubagentFrames = (): SDKMessage[] => [
  msg('assistant', { parent_tool_use_id: 'toolu_agent' }),
  msg('system', { subtype: 'task_progress' }),
  msg('system', { subtype: 'task_notification', status: 'completed' }),
  msg('user', { parent_tool_use_id: 'toolu_agent' }),
  msg('rate_limit_event'),
];

describe('a background subagent working while the main agent idles', () => {
  beforeEach(() => {
    __resetSessionsForTest();
    __resetSubagentTaskStatusForTest();
  });

  it('opens no wake burst until the main agent itself starts a turn', async () => {
    const ch = channelQuery();
    const session = createSession('bg-subagent', () => ch.query);
    const log = newLog();
    armIdle(session, wakeCallbacks(log));
    for (const frame of backgroundSubagentFrames()) ch.emit(frame);
    await vi.waitFor(() => expect(ch.reads()).toBeGreaterThan(5));
    expect(log.starts).toBe(0);

    ch.emit(msg('system', { subtype: 'init' }));
    ch.emit(msg('assistant', { parent_tool_use_id: null }));
    ch.emit(resultMsg());
    await vi.waitFor(() => expect(log.ends).toBe(1));
    expect(log.starts).toBe(1);
  });

  it('pushes a message sent meanwhile straight to the CLI instead of parking it', async () => {
    const ch = channelQuery();
    const session = createSession('bg-subagent-send', () => ch.query);
    const arming = armIdle(session, wakeCallbacks(newLog()));
    for (const frame of backgroundSubagentFrames()) ch.emit(frame);
    await vi.waitFor(() => expect(ch.reads()).toBeGreaterThan(5));

    const pushed = vi.fn();
    const taken = arming.startTurn(userTurn('follow-up'), () => {}, undefined, pushed);
    await vi.waitFor(() => expect(pushed).toHaveBeenCalledOnce());
    ch.emit(resultMsg());
    await taken;
    expect(await arming.done).toEqual({ reason: 'turn-taken-over' });
  });

  it("keeps the still-streaming subagent's frames out of the user's new reply", async () => {
    const ch = channelQuery();
    const session = createSession('bg-subagent-reply', () => ch.query);
    const arming = armIdle(session, wakeCallbacks(newLog()));
    const seen: string[] = [];
    const taken = arming.startTurn(userTurn('follow-up'), (m) => {
      seen.push(`${m.type}:${('parent_tool_use_id' in m && m.parent_tool_use_id) || 'root'}`);
    });
    for (const frame of backgroundSubagentFrames()) ch.emit(frame);
    ch.emit(msg('assistant'));
    ch.emit(resultMsg());
    await taken;
    expect(seen.filter((s) => !s.startsWith('system'))).toEqual([
      'rate_limit_event:root',
      'assistant:root',
      'result:root',
    ]);
  });

  // The CLI may run the notification's own wake turn before the user's message.
  it('resolves a message sent between a notification and its wake turn only on its own result', async () => {
    const ch = channelQuery();
    const session = createSession('bg-notification-window', () => ch.query);
    const arming = armIdle(session, wakeCallbacks(newLog()));
    ch.emit(msg('system', { subtype: 'task_notification', status: 'completed' }));
    await vi.waitFor(() => expect(ch.reads()).toBeGreaterThan(1));

    let settled = false;
    const taken = arming.startTurn(userTurn('follow-up'), () => {}).then(() => (settled = true));
    ch.emit(msg('system', { subtype: 'init' }));
    ch.emit(msg('assistant'));
    ch.emit(msg('result', { subtype: 'success', origin: { kind: 'task-notification' } }));
    await vi.waitFor(() => expect(ch.reads()).toBeGreaterThan(4));
    expect(settled).toBe(false);

    ch.emit(msg('assistant'));
    ch.emit(resultMsg());
    await taken;
    expect(await arming.done).toEqual({ reason: 'turn-taken-over' });
  });
});

/**
 * The wait's liveness rule ends its ADVERTISEMENT and closes stdin; it never stops the reader. The
 * CLI writes complete queued turns for seconds after EOF, so a consumer that stopped there lost
 * whatever came next — measured in the field as the model's final answer reaching the CLI's own
 * transcript and never the chat. See decision `unattended-wake-budget`.
 */
describe('a wait that is over', () => {
  beforeEach(() => {
    __resetSessionsForTest();
    __resetSubagentTaskStatusForTest();
    captureMainMessage.mockClear();
  });

  it('orphans a draining leftover for a fresh turn, and the orphan still salvages to the end', async () => {
    const ch = channelQuery();
    const session = createSession('drain-orphan', () => ch.query);
    const log = newLog();
    const arming = armIdle(
      session,
      wakeCallbacks(log, () => true),
    );

    ch.emit(resultMsg());
    await vi.waitFor(() => expect(session.queue.closed).toBe(true));

    // The executor's leftover branch for a follow-up message: the registry slot frees for a fresh
    // session, but the drain is not killed with it.
    await releaseLeftoverSession('drain-orphan');
    expect(getSession('drain-orphan')).toBeUndefined();

    ch.emit(msg('system', { subtype: 'task_notification' }));
    ch.emit(msg('assistant'));
    ch.emit(resultMsg());
    await vi.waitFor(() => expect(log.ends).toBe(2)); // the orphaned reader still consumed the burst

    ch.end();
    expect((await arming.done).reason).toBe('work-finished');
  });

  // A user-stopped shell or workflow runs no turn, so nothing would ever re-check the wait.
  it('ends an idle wait on request once its work is finished, and only then', async () => {
    const ch = channelQuery();
    const session = createSession('settle', () => ch.query);
    const log = newLog();
    let finished = false;
    const arming = armIdle(
      session,
      wakeCallbacks(log, () => finished),
    );

    arming.settleIfWorkFinished();
    expect(log.waitOvers).toBe(0);

    ch.emit(msg('assistant')); // a burst is open: its own result decides
    await vi.waitFor(() => expect(log.starts).toBe(1));
    finished = true;
    arming.settleIfWorkFinished();
    expect(log.waitOvers).toBe(0);

    ch.emit(resultMsg());
    await vi.waitFor(() => expect(log.waitOvers).toBe(1));
    arming.settleIfWorkFinished(); // latched once
    expect(log.waitOvers).toBe(1);
    ch.end();
    await arming.done;
  });

  it('settles at once when asked while idle with nothing left', async () => {
    const ch = channelQuery();
    const session = createSession('settle-idle', () => ch.query);
    const log = newLog();
    let finished = false;
    const arming = armIdle(
      session,
      wakeCallbacks(log, () => finished),
    );

    finished = true;
    arming.settleIfWorkFinished();

    expect(log.waitOvers).toBe(1);
    expect(session.queue.closed).toBe(true);
    expect(session.busy).toBe(false);
    ch.end();
    expect((await arming.done).reason).toBe('work-finished');
  });

  it('refuses to adopt once the wait is over, so the caller retries on a fresh session', async () => {
    const ch = channelQuery();
    const session = createSession('drain-adopt', () => ch.query);
    const arming = armIdle(
      session,
      wakeCallbacks(newLog(), () => true),
    );

    ch.emit(resultMsg());
    await vi.waitFor(() => expect(session.queue.closed).toBe(true));

    // The hold was checked live before the latch landed — the sink is where the race is decided.
    const rejection = await arming.startTurn(userTurn('too late'), () => {}).catch((err) => err);
    expect(isPumpAdoptRefusedError(rejection)).toBe(true);

    ch.end();
    expect((await arming.done).reason).toBe('work-finished');
  });

  it('settles the advertisement, closes stdin, and reads on to the stream’s real end', async () => {
    const ch = channelQuery();
    const session = createSession('drain', () => ch.query);
    const log = newLog();
    const arming = armIdle(
      session,
      wakeCallbacks(log, () => true),
    );

    ch.emit(msg('assistant'));
    ch.emit(resultMsg());
    await vi.waitFor(() => expect(log.waitOvers).toBe(1));
    expect(session.queue.closed).toBe(true);
    // A follow-up arriving now must not wait on the drain: it takes the fresh-session path at once.
    expect(session.busy).toBe(false);
    expect(session.turnSettled).toBeNull();
    expect(arming.isEnded()).toBe(false);

    ch.emit(msg('system', { subtype: 'task_notification' }));
    ch.emit(msg('assistant'));
    ch.emit(resultMsg());
    await vi.waitFor(() => expect(log.ends).toBe(2));
    expect(log.starts).toBe(2);
    expect(log.waitOvers).toBe(1); // latched once per arming, whatever else arrives

    expect(captureMainMessage).toHaveBeenCalledWith(
      expect.stringContaining('after the wait ended'),
      'warning',
      expect.objectContaining({ surface: 'wake-pump-stand-down', subChatId: 'drain' }),
    );

    ch.end();
    expect(await arming.done).toEqual({ reason: 'work-finished', bursts: 2 });
  });

  it('cannot end on a burst that produced no result frame', async () => {
    const ch = channelQuery();
    const session = createSession('no-result', () => ch.query);
    const log = newLog();
    armIdle(
      session,
      wakeCallbacks(log, () => true),
    );

    // A burst parked on an approval or an unanswered question never reaches a result — which is
    // what makes it impossible to end a wait out from under a question the user has not seen.
    ch.emit(msg('assistant'));
    ch.emit(msg('tool-input-available'));
    await new Promise((r) => setTimeout(r, 0));

    expect(log.starts).toBe(1);
    expect(log.waitOvers).toBe(0);
    expect(session.queue.closed).toBe(false);
    ch.end();
  });

  it('retracts the subagent roster with the wait, not with the session', async () => {
    const publish = vi.fn();
    setSubagentTaskPublisher(publish);
    const ch = channelQuery();
    const session = createSession('roster', () => ch.query);
    const log = newLog();
    const arming = armIdle(
      session,
      wakeCallbacks(log, () => true),
    );

    ch.emit(
      msg('system', {
        subtype: 'task_started',
        task_id: 'a1',
        tool_use_id: 'tool-1',
        subagent_type: 'general-purpose',
      }),
    );
    ch.emit(resultMsg());

    // Left running, the roster spins over a chat the renderer already draws as finished.
    await vi.waitFor(() =>
      expect(publish).toHaveBeenCalledWith({
        subChatId: 'roster',
        toolCallId: 'tool-1',
        running: false,
      }),
    );
    expect(arming.isEnded()).toBe(false);

    // A drain frame must not repopulate the roster: a fresh session for this chat may own it now.
    publish.mockClear();
    ch.emit(
      msg('system', {
        subtype: 'task_started',
        task_id: 'a2',
        tool_use_id: 'tool-2',
        subagent_type: 'general-purpose',
      }),
    );
    ch.emit(resultMsg());
    await vi.waitFor(() => expect(log.ends).toBe(2));
    expect(publish).not.toHaveBeenCalledWith(expect.objectContaining({ running: true }));
    ch.end();
  });

  it('lets an explicit stop end the iterator, since closing stdin again would decide nothing', async () => {
    const ch = channelQuery();
    const session = createSession('stop-in-drain', () => ch.query);
    const arming = armIdle(
      session,
      wakeCallbacks(newLog(), () => true),
    );

    ch.emit(resultMsg());
    await vi.waitFor(() => expect(session.queue.closed).toBe(true));

    endSession('stop-in-drain'); // chat close, provider switch, app quit
    expect(await arming.done).toEqual({ reason: 'work-finished', bursts: 1 });
    expect(createSession('stop-in-drain', () => channelQuery().query)).not.toBe(session);
  });

  it('does not let a stream of ambient idle frames hold a wedged drain open', async () => {
    vi.useFakeTimers();
    try {
      const ch = channelQuery();
      const session = createSession('reap-ambient', () => ch.query);
      const arming = armIdle(
        session,
        wakeCallbacks(newLog(), () => true),
      );

      ch.emit(resultMsg());
      await vi.advanceTimersByTimeAsync(0);
      expect(session.queue.closed).toBe(true);

      // Chatter past the whole deadline: if ambient frames reset it, the reap would now be armed
      // for 60s AFTER the last heartbeat and this wait would outlive the assertion below.
      for (let i = 0; i < 7; i++) {
        ch.emit(ambient());
        await vi.advanceTimersByTimeAsync(10_000);
      }
      await vi.advanceTimersByTimeAsync(1_000);

      expect(await arming.done).toEqual({ reason: 'work-finished', bursts: 1 });
      // Nothing followed the close: this is the wedged CLI, told apart from a reap over late work.
      expect(captureMainMessage).toHaveBeenCalledWith(
        expect.stringContaining('never exited'),
        'warning',
        expect.objectContaining({
          surface: 'wake-pump-stand-down',
          burstsSinceClose: '0',
          sinceLastBurstMs: expect.stringMatching(/^6000\d$/),
        }),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('reaps a CLI that never exits — after quiet only, and never out from under a burst', async () => {
    vi.useFakeTimers();
    try {
      const ch = channelQuery();
      const session = createSession('reap', () => ch.query);
      const log = newLog();
      const arming = armIdle(
        session,
        wakeCallbacks(log, () => true),
      );

      ch.emit(resultMsg());
      await vi.advanceTimersByTimeAsync(0);
      expect(session.queue.closed).toBe(true);

      // Heartbeats are not work. If they postponed the reap, a harness that chatters would keep a
      // wedged CLI — and the flow lease behind it — alive for as long as it kept talking.
      for (let i = 0; i < 5; i++) {
        ch.emit(ambient());
        await vi.advanceTimersByTimeAsync(10_000);
      }
      expect(arming.isEnded()).toBe(false);

      // A real burst is: it restarts the quiet clock, and while it is open nothing may end it —
      // this is what keeps the reap from being the wait ceiling four decisions have rejected.
      ch.emit(msg('assistant'));
      await vi.advanceTimersByTimeAsync(120_000);
      expect(arming.isEnded()).toBe(false);
      expect(log.ends).toBe(1);

      ch.emit(resultMsg());
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(120_000);

      expect(await arming.done).toEqual({ reason: 'work-finished', bursts: 2 });
      expect(captureMainMessage).toHaveBeenCalledWith(
        expect.stringContaining('never exited'),
        'warning',
        expect.objectContaining({ surface: 'wake-pump-stand-down' }),
      );
    } finally {
      vi.useRealTimers();
    }
  });
  // A task's own frames are ambient, so the quiet clock that restarted when the burst opened is
  // the only one running: work a burst launches after stdin closed is ended with the silence.
  it('reaps work a burst launched after stdin closed, once that burst has gone quiet', async () => {
    vi.useFakeTimers();
    try {
      const ch = channelQuery();
      const session = createSession('reap-launched', () => ch.query);
      const arming = armIdle(
        session,
        wakeCallbacks(newLog(), () => true),
      );

      ch.emit(resultMsg());
      await vi.advanceTimersByTimeAsync(0);
      expect(session.queue.closed).toBe(true);

      ch.emit(msg('assistant'));
      ch.emit(msg('system', { subtype: 'task_started', task_id: 'late' }));
      ch.emit(resultMsg());
      await vi.advanceTimersByTimeAsync(0);
      expect(arming.isEnded()).toBe(false);

      for (let i = 0; i < 7; i++) {
        ch.emit(ambient()); // the launched task reporting progress
        ch.emit(msg('assistant', { parent_tool_use_id: 'toolu_late' })); // or a subagent working
        await vi.advanceTimersByTimeAsync(10_000);
      }

      expect(await arming.done).toEqual({ reason: 'work-finished', bursts: 2 });
      expect(captureMainMessage).toHaveBeenCalledWith(
        expect.stringContaining('never exited'),
        'warning',
        // Measured from the burst's first frame, not its result or the task's last heartbeat.
        expect.objectContaining({
          subChatId: 'reap-launched',
          burstsSinceClose: '1',
          sinceLastBurstMs: expect.stringMatching(/^6000\d$/),
        }),
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it('holds the reap while the launched work reports back inside the quiet window', async () => {
    vi.useFakeTimers();
    try {
      const ch = channelQuery();
      const session = createSession('reap-reported', () => ch.query);
      const arming = armIdle(
        session,
        wakeCallbacks(newLog(), () => true),
      );

      ch.emit(resultMsg());
      await vi.advanceTimersByTimeAsync(0);
      ch.emit(msg('assistant'));
      ch.emit(msg('system', { subtype: 'task_started', task_id: 'late' }));
      ch.emit(resultMsg());
      await vi.advanceTimersByTimeAsync(50_000);

      // Its completion's wake turn opens a burst of its own: the clock restarts and nothing ends it.
      ch.emit(msg('system', { subtype: 'task_notification', status: 'completed' }));
      ch.emit(msg('system', { subtype: 'init' }));
      await vi.advanceTimersByTimeAsync(120_000);
      expect(arming.isEnded()).toBe(false);

      ch.emit(resultMsg());
      ch.end();
      expect(await arming.done).toEqual({ reason: 'work-finished', bursts: 3 });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('a session idling between turns', () => {
  let infoLog: MockInstance<typeof log.info>;
  beforeEach(() => {
    __resetSessionsForTest();
    infoLog = vi.spyOn(log, 'info');
  });
  afterEach(() => infoLog.mockRestore());

  let n = 0;
  const idle = () => {
    const ch = channelQuery();
    const session = createSession(`idle-${(n += 1)}`, () => ch.query);
    retainSession(session);
    return { ch, session };
  };
  const retireLines = () =>
    infoLog.mock.calls
      .map(([line]) => String(line))
      .filter((line) => line.startsWith('[Claude Session] retire'));

  it('is watched: the reader pulls its stream, and the topology counts it', async () => {
    const { ch } = idle();

    await vi.waitFor(() => expect(ch.reads()).toBe(1));
    expect(getRuntimeTopologySnapshot().claudeRetainedSessionCount).toBe(1);
  });

  it.each([
    ['rate_limit_event', msg('rate_limit_event')],
    ['commands_changed', msg('system', { subtype: 'commands_changed' })],
    ['notification', msg('system', { subtype: 'notification' })],
    ['state idle', msg('system', { subtype: 'session_state_changed', state: 'idle' })],
    ['task_progress', msg('system', { subtype: 'task_progress' })],
    ['memory_recall', msg('system', { subtype: 'memory_recall' })],
    [
      'a live setter echo',
      msg('user', {
        message: {
          role: 'user',
          content: '<local-command-stdout>Set model to `claude-opus-4-8`</local-command-stdout>',
        },
      }),
    ],
  ])('stays idle through %s', async (_, frame) => {
    const { ch, session } = idle();

    ch.emit(frame);

    await vi.waitFor(() => expect(ch.reads()).toBe(2));
    expect(session.retained).not.toBeNull();
    expect(getSession(session.subChatId)).toBe(session);
  });

  it.each([
    ['assistant', msg('assistant')],
    ['task_notification', msg('system', { subtype: 'task_notification' })],
    ['state running', msg('system', { subtype: 'session_state_changed', state: 'running' })],
  ])('is retired when the CLI starts a turn of its own (%s)', async (_, frame) => {
    const { ch, session } = idle();

    ch.emit(frame);

    await vi.waitFor(() => expect(getSession(session.subChatId)).toBeUndefined());
    expect(session.query.close).toHaveBeenCalledOnce();
    expect(retireLines()).toEqual([
      `[Claude Session] retire sub=${session.subChatId} reason=idle-activity`,
    ]);
  });

  it('is retired when its stream ends', async () => {
    const { ch, session } = idle();

    ch.end();

    await vi.waitFor(() => expect(getSession(session.subChatId)).toBeUndefined());
    expect(session.loop.exited).toBe(true);
    expect(retireLines()).toEqual([
      `[Claude Session] retire sub=${session.subChatId} reason=stream-ended`,
    ]);
  });

  it('parks in the gap after a turn, so a post-result wake still reaches a wake arming', async () => {
    const ch = channelQuery();
    const session = createSession('post-result', () => ch.query);
    const turn = runTurn(session, userTurn('hi'), () => {});
    ch.emit(resultMsg());
    await turn;
    const reads = ch.reads();

    ch.emit(msg('system', { subtype: 'task_notification' }));
    ch.emit(msg('assistant'));
    ch.emit(resultMsg());
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(ch.reads()).toBe(reads);

    const wakes = newLog();
    armIdle(session, wakeCallbacks(wakes));
    await vi.waitFor(() => expect(wakes.ends).toBe(1));
  });
});

describe('a turn the CLI starts on its own while kept idle', () => {
  let infoLog: MockInstance;
  beforeEach(() => {
    __resetSessionsForTest();
    infoLog = vi.spyOn(log, 'info');
  });
  afterEach(() => infoLog.mockRestore());

  // A message from another session: the CLI reports where it came from only on the result.
  const peerResult = () =>
    msg('result', { subtype: 'success', session_id: 's', origin: { kind: 'peer', from: 'x' } });
  let n = 0;
  /** A kept-idle session whose spawn wired the hand-over, as every chat CLI's does. */
  const handingOver = (prewarm = false) => {
    const ch = channelQuery();
    const dispatched: string[] = [];
    const session = createSession(`self-${(n += 1)}`, () => ch.query, {
      onSelfStartedTurn: (s) => dispatched.push(s.subChatId),
    });
    retainSession(session, { prewarm });
    return { ch, session, dispatched };
  };
  const startTurn = async (h: ReturnType<typeof handingOver>) => {
    h.ch.emit(msg('system', { subtype: 'init' }));
    await vi.waitFor(() => expect(h.dispatched).toEqual([h.session.subChatId]));
  };

  it('goes to the execute that adopts it, from its first frame to its own result', async () => {
    const h = handingOver();
    await startTurn(h);
    expect(h.session.retained).toBeNull();
    expect(h.session.busy).toBe(true);

    const seen: string[] = [];
    const adopted = adoptSelfStartedTurn(h.session, (m) => void seen.push(m.type));
    h.ch.emit(msg('assistant'));
    h.ch.emit(peerResult());
    await adopted;

    expect(seen).toEqual(['system', 'assistant', 'result']);
    expect(h.session.busy).toBe(false);
    expect(getSession(h.session.subChatId)).toBe(h.session);
  });

  it('gives way to a send while no execute has adopted it', async () => {
    const h = handingOver();
    await startTurn(h);

    await releaseLeftoverSession(h.session.subChatId);

    expect(getSession(h.session.subChatId)).toBeUndefined();
    expect(h.session.busy).toBe(false);
    expect(infoLog.mock.calls.map(([line]) => String(line))).toContain(
      `[Claude Session] retire sub=${h.session.subChatId} reason=self-turn-preempted`,
    );
    const late = adoptSelfStartedTurn(h.session, () => {});
    await expect(late).rejects.toSatisfy(isPumpAdoptRefusedError);
  });

  it("realigns a failed handler to the turn's own result, leaving the next turn unread", async () => {
    const h = handingOver();
    await startTurn(h);
    const adopted = adoptSelfStartedTurn(h.session, (m) => {
      if (m.type === 'assistant') throw new Error('sink failed');
    });
    h.ch.emit(msg('assistant'));
    h.ch.emit(peerResult());
    h.ch.emit(msg('assistant'));
    h.ch.emit(resultMsg());

    await expect(adopted).rejects.toThrow('sink failed');
    await new Promise((resolve) => setTimeout(resolve, 10));
    // init, the failing assistant frame, then the drain stops at the peer turn's own result.
    expect(h.ch.reads()).toBe(3);
  });

  // Only `init` opens a turn: a model frame, a result or a local-command echo with no turn behind it
  // would otherwise leave the chat busy waiting for a result that never comes.
  it.each([
    ['a root assistant frame', msg('assistant')],
    ['a bare result', resultMsg()],
    ['a local-command echo', msg('user', { message: { content: '<local-command-stderr>x' } })],
  ])('still retires on %s, which opens no turn of its own', async (_, frame) => {
    const h = handingOver();
    h.ch.emit(frame);

    await vi.waitFor(() => expect(getSession(h.session.subChatId)).toBeUndefined());
    expect(h.dispatched).toEqual([]);
  });

  it('waits through the state turning to running for the init that opens the turn', async () => {
    const h = handingOver();
    h.ch.emit(msg('system', { subtype: 'session_state_changed', state: 'running' }));
    await vi.waitFor(() => expect(h.ch.reads()).toBe(2));
    expect(h.session.retained).not.toBeNull();

    await startTurn(h);
    expect(h.session.busy).toBe(true);
  });

  it('waits through a task notification to a pre-warm for the init of the turn answering it', async () => {
    const h = handingOver(true);
    h.ch.emit(msg('system', { subtype: 'task_notification' }));
    await vi.waitFor(() => expect(h.ch.reads()).toBe(2));
    expect(h.session.retained).not.toBeNull();
    expect(h.dispatched).toEqual([]);

    await startTurn(h);
    expect(h.session.busy).toBe(true);
  });

  it('retires on a task notification once it has run a turn, whose mode may not be the chat’s', async () => {
    const h = handingOver();
    h.ch.emit(msg('system', { subtype: 'task_notification' }));

    await vi.waitFor(() => expect(getSession(h.session.subChatId)).toBeUndefined());
    expect(h.dispatched).toEqual([]);
  });
});

describe('a claimed turn prepares under busy before its push', () => {
  beforeEach(() => __resetSessionsForTest());

  /** An idle session a send has just claimed: its reader is already watching the stream. */
  const claimed = (id: string) => {
    const ch = channelQuery();
    const session = createSession(id, () => ch.query, { sdkSessionId: 's' });
    retainSession(session);
    claimRetainedSession(id, { keyParts: {}, persistedSessionId: 's', flowTurn: false });
    return { ch, session };
  };
  const accept = async () => true;
  const prompts = (session: ReturnType<typeof createSession>) => {
    const pushed: unknown[] = [];
    const push = session.queue.push.bind(session.queue);
    session.queue.push = (message) => {
      pushed.push(message);
      push(message);
    };
    return pushed;
  };

  it('pushes once beforePush resolves, holding busy meanwhile', async () => {
    const { ch, session } = claimed('prep');
    const pushed = prompts(session);
    let ready = () => {};
    const turn = runTurn(
      session,
      userTurn('hi'),
      () => {},
      () => new Promise<boolean>((resolve) => (ready = () => resolve(true))),
    );

    expect(session.busy).toBe(true);
    expect(pushed).toHaveLength(0);
    ch.emit(msg('system', { subtype: 'task_progress' }));
    ready();
    await vi.waitFor(() => expect(pushed).toHaveLength(1));
    ch.emit(resultMsg());
    await turn;
  });

  it.each([
    ['a result', resultMsg()],
    ['model output', msg('assistant')],
  ])('%s, from a turn the CLI was already running, refuses the claim', async (label, frame) => {
    const { ch, session } = claimed(`prep-busy-${label}`);
    const pushed = prompts(session);
    const seen: SDKMessage[] = [];
    let ready = () => {};
    const turn = runTurn(
      session,
      userTurn('hi'),
      (m) => void seen.push(m),
      () => new Promise<boolean>((resolve) => (ready = () => resolve(true))),
    ).catch((err: unknown) => err);

    ch.emit(frame);
    const outcome = await turn;
    ready();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(isPumpAdoptRefusedError(outcome)).toBe(true);
    expect(pushed).toHaveLength(0);
    expect(seen).toHaveLength(0);
    // Closing stdin would let that turn run on, acting for the claimer: the CLI is force-closed.
    expect(session.query.close).toHaveBeenCalledOnce();
    expect(getSession(session.subChatId)).toBeUndefined();
  });

  it('a refused beforePush ends the turn adopt-refused with nothing pushed', async () => {
    const { session } = claimed('prep-refused');
    const pushed = prompts(session);

    const outcome = await runTurn(
      session,
      userTurn('hi'),
      () => {},
      async () => false,
    ).catch((err: unknown) => err);

    expect(isPumpAdoptRefusedError(outcome)).toBe(true);
    expect(pushed).toHaveLength(0);
    expect(session.busy).toBe(false);
  });

  it('a stream that ends while beforePush awaits ends the turn, and nothing is pushed after', async () => {
    const { ch, session } = claimed('prep-dead');
    const pushed = prompts(session);
    let ready = () => {};
    const turn = runTurn(
      session,
      userTurn('hi'),
      () => {},
      () => new Promise<boolean>((resolve) => (ready = () => resolve(true))),
    ).catch((err: unknown) => err);

    ch.end();
    const outcome = await turn;
    ready();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(isPumpAdoptRefusedError(outcome)).toBe(true);
    expect(pushed).toHaveLength(0);
  });

  it('a claimed CLI that dies after the push, before the model says anything, is adopt-refused', async () => {
    const { ch, session } = claimed('died-unserved');
    const pushed = prompts(session);
    const turn = runTurn(session, userTurn('hi'), () => {}, accept).catch((e: unknown) => e);
    await vi.waitFor(() => expect(pushed).toHaveLength(1));

    ch.emit(msg('system', { subtype: 'init' }));
    ch.end();

    expect(isPumpAdoptRefusedError(await turn)).toBe(true);
  });

  it.each([
    ['its handler throws', false],
    ['its CLI dies after the model spoke', true],
  ])('a claimed turn whose %s keeps its own error: it already ran', async (_, dies) => {
    const { ch, session } = claimed(`served-${dies}`);
    const pushed = prompts(session);
    const onMessage = () => {
      if (!dies) throw new Error('handler failed');
    };
    const turn = runTurn(session, userTurn('hi'), onMessage, accept).catch((e: unknown) => e);
    await vi.waitFor(() => expect(pushed).toHaveLength(1));

    ch.emit(msg('assistant'));
    if (dies) ch.end();
    else ch.emit(resultMsg());

    const outcome = await turn;
    expect(outcome).toBeInstanceOf(Error);
    expect(isPumpAdoptRefusedError(outcome)).toBe(false);
  });
});

// sc-3666: the executor asserts the user's message reached the CLI before reporting a turn as
// complete, so `onPushed` must fire exactly when — and only when — the push happens.
describe('onPushed reports the actual push of the turn message', () => {
  beforeEach(() => __resetSessionsForTest());

  it('fires once for a fresh turn, before the turn resolves', async () => {
    const ch = channelQuery();
    const session = createSession('pushed-fresh', () => ch.query);
    const onPushed = vi.fn();

    const turn = runTurn(session, userTurn('hi'), () => {}, undefined, onPushed);
    expect(onPushed).toHaveBeenCalledOnce();
    ch.emit(resultMsg());
    await turn;

    expect(onPushed).toHaveBeenCalledOnce();
  });

  it('waits for a claimed turn’s beforePush, and never fires when it refuses', async () => {
    const ch = channelQuery();
    const session = createSession('pushed-claimed', () => ch.query, { sdkSessionId: 's' });
    retainSession(session);
    claimRetainedSession('pushed-claimed', {
      keyParts: {},
      persistedSessionId: 's',
      flowTurn: false,
    });
    const onPushed = vi.fn();
    let ready: (ok: boolean) => void = () => {};

    const turn = runTurn(
      session,
      userTurn('hi'),
      () => {},
      () => new Promise<boolean>((resolve) => (ready = resolve)),
      onPushed,
    ).catch((err: unknown) => err);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(onPushed).not.toHaveBeenCalled();

    ready(false);
    expect(isPumpAdoptRefusedError(await turn)).toBe(true);
    expect(onPushed).not.toHaveBeenCalled();
  });

  it('fires for a takeover of an idle arming', async () => {
    const ch = channelQuery();
    const session = createSession('pushed-takeover', () => ch.query);
    const arming = armIdle(session, wakeCallbacks(newLog()));
    const onPushed = vi.fn();

    const taken = arming.startTurn(userTurn('follow-up'), () => {}, undefined, onPushed);
    await vi.waitFor(() => expect(onPushed).toHaveBeenCalledOnce());
    ch.emit(resultMsg());
    await taken;

    expect(onPushed).toHaveBeenCalledOnce();
  });

  it('holds a mid-burst takeover until the burst’s result, then fires once', async () => {
    const ch = channelQuery();
    const session = createSession('pushed-midburst', () => ch.query);
    const arming = armIdle(session, wakeCallbacks(newLog()));
    const onPushed = vi.fn();

    ch.emit(msg('assistant'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    const taken = arming.startTurn(userTurn('follow-up'), () => {}, undefined, onPushed);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(onPushed).not.toHaveBeenCalled();

    ch.emit(resultMsg()); // the burst's own result
    await vi.waitFor(() => expect(onPushed).toHaveBeenCalledOnce());
    ch.emit(resultMsg()); // the adopted turn's result
    await taken;
    expect(onPushed).toHaveBeenCalledOnce();
  });

  it('never fires when the arming’s stream ends before the takeover could push', async () => {
    const ch = channelQuery();
    const session = createSession('pushed-dead-arming', () => ch.query);
    const arming = armIdle(session, wakeCallbacks(newLog()));
    const onPushed = vi.fn();

    ch.emit(msg('assistant'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    const taken = arming
      .startTurn(userTurn('lost?'), () => {}, undefined, onPushed)
      .catch((err: unknown) => err);
    ch.end();

    expect(isPumpAdoptRefusedError(await taken)).toBe(true);
    expect(onPushed).not.toHaveBeenCalled();
  });
});
