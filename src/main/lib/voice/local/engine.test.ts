import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLocalEngine, type FromWorker, type SpeechJob, type SpeechProcess } from './engine';

const files = { library: '', model: '', pronunciation: '', cache: '', backend: 'vulkan' };
const job = { text: 'Hello.', voice: 'af_heart', speed: 1 };
const audio = { pcm: new ArrayBuffer(2), sampleRate: 24_000, speed: 1 };

/** Stands in for the speech process; `react` decides what it does with each job. */
class FakeProcess {
  private onMessage = (_message: FromWorker): void => {};
  private onExit = (): void => {};
  jobs: SpeechJob[] = [];
  killed = false;

  constructor(
    readonly backend: string,
    private readonly react: (process: FakeProcess) => void,
  ) {}

  on: SpeechProcess['on'] = (event: string, listener: (message: FromWorker) => void) => {
    if (event === 'message') this.onMessage = listener;
    else this.onExit = () => listener({ kind: 'open' });
  };
  postMessage(sent: SpeechJob): void {
    this.jobs.push(sent);
    queueMicrotask(() => this.react(this));
  }
  say(message: FromWorker): void {
    this.onMessage(message);
  }
  exit(): void {
    this.onExit();
  }
  kill(): void {
    this.killed = true;
    queueMicrotask(() => this.exit());
  }
}

const answers = (process: FakeProcess) => {
  process.say({ kind: 'open' });
  process.say({ kind: 'audio', audio });
};

/** An engine whose nth process behaves as the nth reaction, the last one repeating. */
function engineWith(...reactions: ((process: FakeProcess) => void)[]) {
  const started: FakeProcess[] = [];
  const engine = createLocalEngine((_files, backend) => {
    const process = new FakeProcess(backend, reactions[started.length] ?? reactions.at(-1)!);
    started.push(process);
    return process;
  });
  const speak = (signal = new AbortController().signal) => engine.speak(job, files, signal);
  return { engine, started, speak };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('local voice engine', () => {
  it('starts on the first sentence and keeps one process for the next', async () => {
    const { started, speak } = engineWith(answers);
    expect(started).toHaveLength(0);
    await expect(speak()).resolves.toBe(audio);
    await speak();
    expect(started).toHaveLength(1);
    expect(started[0].jobs).toHaveLength(2);
  });

  it('gives the process one sentence at a time', async () => {
    const { started, speak } = engineWith((process) => process.say({ kind: 'open' }));
    const first = speak();
    const second = speak();
    await vi.advanceTimersByTimeAsync(0);
    expect(started[0].jobs).toHaveLength(1);
    started[0].say({ kind: 'audio', audio });
    await first;
    await vi.advanceTimersByTimeAsync(0);
    expect(started[0].jobs).toHaveLength(2);
    started[0].say({ kind: 'audio', audio });
    await second;
  });

  it('keeps the process when only one sentence cannot be read', async () => {
    const { started, speak } = engineWith((process) => {
      if (process.jobs.length > 1) return answers(process);
      process.say({ kind: 'open' });
      process.say({ kind: 'failed', reason: 'x' });
    });
    await expect(speak()).rejects.toThrow('The voice could not read this. Try again.');
    await expect(speak()).resolves.toBe(audio);
    expect(started).toHaveLength(1);
  });

  it('ends a process that could not open the model, even when the sentence was stopped', async () => {
    const { started, speak } = engineWith(() => {}, answers);
    const controller = new AbortController();
    const outcome = expect(speak(controller.signal)).rejects.toThrow('aborted');
    await vi.advanceTimersByTimeAsync(0);
    controller.abort();
    started[0].say({ kind: 'failed', reason: 'x' });
    await outcome;
    expect(started[0].killed).toBe(true);
    await expect(speak()).resolves.toBe(audio);
  });

  it.each([
    [
      'cannot open the model',
      (process: FakeProcess) => process.say({ kind: 'failed', reason: 'x' }),
    ],
    ['crashes opening it', (process: FakeProcess) => process.exit()],
    [
      'crashes speaking',
      (process: FakeProcess) => {
        process.say({ kind: 'open' });
        process.exit();
      },
    ],
  ])(
    'says the sentence on the CPU, and stays there, when the graphics card %s',
    async (_, fail) => {
      const { engine, started, speak } = engineWith(fail, answers);
      await expect(speak()).resolves.toBe(audio);
      await engine.stop();
      await speak();
      expect(started.map(({ backend }) => backend)).toEqual(['vulkan', 'cpu', 'cpu']);
    },
  );

  it('says what to do when the CPU fails too', async () => {
    const { started, speak } = engineWith((process) => process.exit());
    await expect(speak()).rejects.toThrow('The voice stopped working.');
    expect(started).toHaveLength(2);
  });

  it('ends the process after a minute without speech', async () => {
    const { started, speak } = engineWith(answers);
    await speak();
    await vi.advanceTimersByTimeAsync(59_000);
    await speak();
    await vi.advanceTimersByTimeAsync(59_000);
    expect(started[0].killed).toBe(false);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(started[0].killed).toBe(true);
    await speak();
    expect(started).toHaveLength(2);
  });

  it('loads ahead of the first sentence, and stays until the last one who asked lets go', async () => {
    const { engine, started, speak } = engineWith(answers);
    const [release, releaseOther] = [engine.keepWarm(files), engine.keepWarm(files)];
    expect(started).toHaveLength(1);
    await speak();
    release();
    release();
    await vi.advanceTimersByTimeAsync(600_000);
    expect(started[0].killed).toBe(false);
    releaseOther();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(started[0].killed).toBe(true);
  });

  it.each(['before', 'after'])('outlives a long sentence stopped %s it is kept', async (when) => {
    const { engine, started, speak } = engineWith((process) => process.say({ kind: 'open' }));
    if (when === 'after') engine.keepWarm(files);
    const controller = new AbortController();
    const speaking = speak(controller.signal);
    await vi.advanceTimersByTimeAsync(0);
    controller.abort();
    if (when === 'before') engine.keepWarm(files);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(started[0].killed).toBe(false);
    started[0].say({ kind: 'audio', audio });
    await speaking;
  });

  it('is started afresh when it could not open while nobody was waiting', async () => {
    const { engine, started, speak } = engineWith(() => {}, answers);
    engine.keepWarm(files);
    started[0].say({ kind: 'failed', reason: 'x' });
    await vi.advanceTimersByTimeAsync(0);
    await expect(speak()).resolves.toBe(audio);
    expect(started).toHaveLength(2);
  });

  it('never starts for a sentence stopped while it waited', async () => {
    const { started, speak } = engineWith(answers);
    await expect(speak(AbortSignal.abort())).rejects.toThrow('aborted');
    expect(started).toHaveLength(0);
  });

  it('keeps the process when a stopped sentence ends within two seconds', async () => {
    const { started, speak } = engineWith((process) => {
      process.say({ kind: 'open' });
      setTimeout(() => process.say({ kind: 'audio', audio }), 500);
    });
    const controller = new AbortController();
    const speaking = speak(controller.signal);
    await vi.advanceTimersByTimeAsync(0);
    controller.abort();
    await vi.advanceTimersByTimeAsync(5_000);
    await speaking;
    expect(started[0].killed).toBe(false);
  });

  it('ends the process when a stopped sentence goes on for longer', async () => {
    const { started, speak } = engineWith((process) => process.say({ kind: 'open' }), answers);
    const controller = new AbortController();
    const outcome = expect(speak(controller.signal)).rejects.toThrow('aborted');
    await vi.advanceTimersByTimeAsync(0);
    controller.abort();
    await vi.advanceTimersByTimeAsync(1_900);
    expect(started[0].killed).toBe(false);
    await vi.advanceTimersByTimeAsync(100);
    expect(started[0].killed).toBe(true);
    await outcome;
    await expect(speak()).resolves.toBe(audio);
    expect(started).toHaveLength(2);
  });
});
