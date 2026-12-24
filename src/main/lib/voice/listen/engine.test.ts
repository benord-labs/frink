import log from 'electron-log';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Heard } from '../../../../shared/types/voice/listening';
import { createListener, type FromListener, type ListenerProcess, type ToListener } from './engine';

const files = { library: '', activity: '', turn: '', words: '', backend: 'metal' };

/** Stands in for the listening process. */
class FakeProcess {
  private onMessage = (_message: FromListener): void => {};
  private onExit: (() => void)[] = [];
  got: ToListener[] = [];
  killed = false;

  constructor(readonly backend: string) {}

  on: ListenerProcess['on'] = (event: string, listener: (message: FromListener) => void) => {
    if (event === 'message') this.onMessage = listener;
    else this.onExit.push(() => listener({ kind: 'opened' }));
  };
  postMessage(message: ToListener): void {
    this.got.push(message);
  }
  say(message: FromListener): void {
    this.onMessage(message);
  }
  exit(): void {
    for (const listener of this.onExit) listener();
  }
  kill(): void {
    this.killed = true;
    this.exit();
  }
  kinds = () => this.got.map(({ kind }) => kind);
}

function setup() {
  const started: FakeProcess[] = [];
  let quit = (): void => {};
  const listener = createListener(
    (_files, backend) => {
      const process = new FakeProcess(backend);
      started.push(process);
      return process;
    },
    (stop) => (quit = stop),
  );
  const listen = (id: string) => {
    const heard: Heard[] = [];
    const session = listener.start({ id }, files, (event) => heard.push(event));
    return { ...session, heard, kinds: () => heard.map(({ kind }) => kind) };
  };
  return { started, listener, listen, quit: () => quit() };
}

const block = new Float32Array(1);

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('listening engine', () => {
  it('keeps what is said while the model opens, then passes words on', () => {
    const { started, listen } = setup();
    const session = listen('a');
    session.audio(block);
    session.hurry();
    session.finish();
    expect(started[0].got).toEqual([]);
    started[0].say({ kind: 'opened' });
    expect(started[0].kinds()).toEqual(['start', 'audio', 'hurry', 'finish']);

    started[0].say({ kind: 'heard', id: 'a', heard: { kind: 'final', text: 'hi', more: false } });
    started[0].say({ kind: 'heard', id: 'a', heard: { kind: 'closed' } });
    started[0].say({ kind: 'heard', id: 'a', heard: { kind: 'closed' } });
    expect(session.kinds()).toEqual(['opened', 'final', 'closed']);
  });

  it('keeps to the graphics card when the process is ended between sessions', () => {
    const { started, listen } = setup();
    const session = listen('a');
    started[0].say({ kind: 'opened' });
    session.cancel();
    started[0].exit();
    listen('b');
    expect(started[1].backend).toBe('metal');
  });

  it('opens on the processor when the graphics card fails, with nothing said lost', () => {
    const { started, listen } = setup();
    const session = listen('a');
    session.audio(block);
    started[0].exit();
    expect(started.map(({ backend }) => backend)).toEqual(['metal', 'cpu']);
    started[1].say({ kind: 'opened' });
    expect(started[1].kinds()).toEqual(['start', 'audio']);
    expect(session.kinds()).toEqual(['opened']);
  });

  it('says what to do when the processor cannot open it either', () => {
    const { started, listen } = setup();
    const session = listen('a');
    started[0].say({ kind: 'broken', reason: 'x' });
    started[1].say({ kind: 'broken', reason: 'x' });
    expect(session.heard).toEqual([
      { kind: 'failed', reason: expect.stringContaining('download it again') },
    ]);
    expect(started).toHaveLength(2);
  });

  it('ends a session that breaks part-way, and uses the processor for the next', () => {
    const { started, listen } = setup();
    const session = listen('a');
    started[0].say({ kind: 'opened' });
    started[0].exit();
    expect(session.kinds()).toEqual(['opened', 'failed']);
    listen('b');
    expect(started.map(({ backend }) => backend)).toEqual(['metal', 'cpu']);
  });

  it('closes the first session when a second starts, and ignores its late words', () => {
    const { started, listen } = setup();
    const first = listen('a');
    started[0].say({ kind: 'opened' });
    const second = listen('b');
    first.audio(block);
    started[0].say({ kind: 'heard', id: 'a', heard: { kind: 'live', text: 'late' } });
    expect(first.heard.at(-1)).toEqual({
      kind: 'failed',
      reason: 'Frink started listening somewhere else.',
    });
    expect(first.kinds()).toEqual(['opened', 'failed']);
    expect(second.kinds()).toEqual(['opened']);
    expect(started[0].kinds()).toEqual(['start', 'cancel', 'start']);
    expect(started).toHaveLength(1);
  });

  it('closes a session whose window has gone quiet, but not one that still sends silence', () => {
    const { started, listen } = setup();
    const session = listen('a');
    started[0].say({ kind: 'opened' });
    for (let second = 0; second < 30; second++) {
      vi.advanceTimersByTime(1_000);
      session.audio(block);
    }
    expect(session.kinds()).toEqual(['opened']);
    vi.advanceTimersByTime(10_000);
    expect(session.kinds()).toEqual(['opened', 'failed']);
  });

  it('gives up on a process that never answers the last words', () => {
    const { started, listen } = setup();
    const session = listen('a');
    started[0].say({ kind: 'opened' });
    session.finish();
    vi.advanceTimersByTime(60_000);
    expect(session.kinds()).toEqual(['opened', 'failed']);
    expect(started[0].killed).toBe(true);
  });

  it('keeps the model for a minute after a session, then ends the process', async () => {
    const { started, listen } = setup();
    listen('a').cancel();
    vi.advanceTimersByTime(59_000);
    listen('b').cancel();
    vi.advanceTimersByTime(59_000);
    expect(started[0].killed).toBe(false);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(started[0].killed).toBe(true);
    listen('c');
    expect(started).toHaveLength(2);
    expect(started[1].backend).toBe('metal');
  });

  it('closes the session and waits for the process when stopped', async () => {
    const { started, listener, listen } = setup();
    const session = listen('a');
    await listener.stop();
    // Not `closed`, which would send a message that still waits for its last words.
    expect(session.kinds()).toEqual(['failed']);
    expect(started[0].killed).toBe(true);
  });

  it('warns when the process ends by itself, but not when the app quits', () => {
    const warn = vi.spyOn(log, 'warn').mockImplementation(() => {});
    const crashed = setup();
    crashed.listen('a').cancel();
    crashed.started[0].exit();
    expect(warn).toHaveBeenCalledTimes(1);
    const closing = setup();
    closing.listen('a');
    closing.quit();
    closing.started[0].exit();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(closing.started).toHaveLength(1);
    warn.mockRestore();
  });
});
