import log from 'electron-log';
import { type Speech, VoiceError } from '../speech';
import type { InstalledFiles } from './install';

export type SpeechJob = { text: string; voice: string; speed: number };

/** The worker's first message says whether the model opened; then one answer comes per job. */
export type FromWorker =
  | { kind: 'open' }
  | { kind: 'audio'; audio: Speech }
  | { kind: 'failed'; reason: string };

/** The parts of Electron's UtilityProcess used here. */
export type SpeechProcess = {
  postMessage: (job: SpeechJob, transfer: []) => void;
  on: {
    (event: 'message', listener: (message: FromWorker) => void): void;
    (event: 'exit', listener: () => void): void;
  };
  /** Ends the process at once, even inside a call into the model. */
  kill: () => void;
};

type Fork = (files: InstalledFiles, backend: string) => SpeechProcess;
type Running = {
  process: SpeechProcess;
  opened: boolean;
  exited: Promise<void>;
  answer: (message: FromWorker) => void;
};

/** A sentence still being made this long after a stop ends the process with it. */
const STOP_GRACE_MS = 2_000;
const IDLE_MS = 60_000;

/** The local voice's process: started by the first sentence, ended when idle, one job at a time. */
export function createLocalEngine(fork: Fork) {
  let running: Running | null = null;
  let onCpu = false;
  let idle: ReturnType<typeof setTimeout> | undefined;
  let queue: Promise<unknown> = Promise.resolve();
  /** How many callers want the process kept, with no idle end and no end on a stop. */
  let warm = 0;

  function start(files: InstalledFiles, backend: string): Running {
    const process = fork(files, backend);
    let ended = () => {};
    const exited = new Promise<void>((resolve) => (ended = resolve));
    const started: Running = {
      process,
      opened: false,
      exited,
      // Started ahead of any sentence, a model that cannot open has nobody waiting to hear it.
      answer: () => {
        if (running === started) process.kill();
      },
    };
    process.on('message', (message) => {
      if (message.kind === 'open') started.opened = true;
      else started.answer(message);
    });
    process.on('exit', () => {
      if (running === started) running = null;
      started.answer({ kind: 'failed', reason: 'the process ended' });
      ended();
    });
    return started;
  }

  function restartIdle(): void {
    clearTimeout(idle);
    if (running && !warm) idle = setTimeout(() => void stop(), IDLE_MS);
  }

  async function stop(): Promise<void> {
    clearTimeout(idle);
    const stopping = running;
    running = null;
    stopping?.process.kill();
    await stopping?.exited;
  }

  /** Hands over one job and waits for its answer; a job stopped for too long ends the process. */
  async function ask(asked: Running, job: SpeechJob, signal: AbortSignal): Promise<FromWorker> {
    let grace: ReturnType<typeof setTimeout> | undefined;
    const endUnlessWarm = () => {
      // Loading the model again would cost more than the rest of the sentence.
      if (!warm) void stop();
    };
    const onAbort = () => (grace = setTimeout(endUnlessWarm, STOP_GRACE_MS));
    signal.addEventListener('abort', onAbort);
    const message = await new Promise<FromWorker>((resolve) => {
      asked.answer = resolve;
      asked.process.postMessage(job, []);
    });
    signal.removeEventListener('abort', onAbort);
    clearTimeout(grace);
    return message;
  }

  const ready = (files: InstalledFiles) =>
    (running ??= start(files, onCpu ? 'cpu' : files.backend));

  async function run(job: SpeechJob, files: InstalledFiles, signal: AbortSignal): Promise<Speech> {
    signal.throwIfAborted();
    clearTimeout(idle);
    const current = ready(files);
    const message = await ask(current, job, signal);
    restartIdle();
    if (message.kind === 'audio') return message.audio;
    // A process that ended, or never opened the model, is no use to the next sentence either.
    const broken = running !== current || !current.opened;
    if (broken) await stop();
    signal.throwIfAborted();
    log.warn(`[voice] local voice failed: ${message.kind === 'failed' && message.reason}`);
    if (!broken) throw new VoiceError('The voice could not read this. Try again.');
    if (onCpu || files.backend === 'cpu')
      throw new VoiceError(
        'The voice stopped working. If it happens again, remove it in Settings, Voice, then download it again.',
      );
    onCpu = true;
    return run(job, files, signal);
  }

  return {
    /** Speaks one sentence. After a graphics card fails, the CPU is used until restart. */
    speak(job: SpeechJob, files: InstalledFiles, signal: AbortSignal): Promise<Speech> {
      const result = queue.then(() => run(job, files, signal));
      queue = result.catch(() => undefined);
      return result;
    },
    /** Loads the voice now and keeps it loaded until the returned release is called. */
    keepWarm(files: InstalledFiles): () => void {
      let released = false;
      warm += 1;
      clearTimeout(idle);
      ready(files);
      return () => {
        if (released) return;
        released = true;
        warm -= 1;
        restartIdle();
      };
    },
    stop,
  };
}
