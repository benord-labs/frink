import log from 'electron-log';
import type { Heard } from '../../../../shared/types/voice/listening';
import type { ListeningPaths } from './models';

export type ToListener =
  | { kind: 'start'; id: string; quick: boolean }
  | { kind: 'hurry' | 'finish' | 'cancel'; id: string }
  | { kind: 'audio'; id: string; samples: Float32Array };

/** `opened` comes once per process; what is heard then carries its session's id. */
export type FromListener =
  | { kind: 'opened' }
  | { kind: 'heard'; id: string; heard: Heard }
  | { kind: 'broken'; reason: string };

/** The parts of Electron's UtilityProcess used here. */
export type ListenerProcess = {
  postMessage: (message: ToListener, transfer: []) => void;
  on: {
    (event: 'message', listener: (message: FromListener) => void): void;
    (event: 'exit', listener: () => void): void;
  };
  kill: () => void;
};

export type ListeningFiles = ListeningPaths & { backend: string };

export type Session = {
  audio: (samples: Float32Array) => void;
  /** Asks for the words so far now, rather than at the next live pass. */
  hurry: () => void;
  /** Settles what was said, then closes. */
  finish: () => void;
  /** Drops what is not settled and closes. */
  cancel: () => void;
};

type Running = { process: ListenerProcess; opened: boolean; exited: Promise<void> };
type Open = {
  id: string;
  files: ListeningFiles;
  onHeard: (heard: Heard) => void;
  /** What was asked before the model opened. */
  waiting: ToListener[];
  finishing: boolean;
  deadline?: ReturnType<typeof setTimeout>;
};

/** An open microphone sends blocks even in silence, so a gap means its window is gone or asleep. */
const NO_AUDIO_MS = 10_000;
const LAST_WORDS_MS = 60_000;
const IDLE_MS = 60_000;

const STOPPED = 'Listening stopped.';
const MOVED = 'Frink started listening somewhere else.';
const NEVER_OPENED =
  'Frink could not start listening. If it happens again, remove Dictation in Settings, Voice, then download it again.';

/** The listening process: one session at a time, ended when idle and when the app quits. */
export function createListener(
  fork: (files: ListeningFiles, backend: string) => ListenerProcess,
  onQuit: (stop: () => void) => void,
) {
  let running: Running | null = null;
  let current: Open | null = null;
  let onCpu = false;
  let idle: ReturnType<typeof setTimeout> | undefined;

  /** Ends `session` with its last event; later messages for it are ignored. */
  function close(session: Open, last: Heard): void {
    if (current !== session) return;
    clearTimeout(session.deadline);
    current = null;
    idle = setTimeout(() => void stop(), IDLE_MS);
    session.onHeard(last);
  }

  function send(session: Open, message: ToListener): void {
    if (current !== session) return;
    if (running?.opened) running.process.postMessage(message, []);
    else session.waiting.push(message);
  }

  function launch(files: ListeningFiles): Running {
    const backend = onCpu ? 'cpu' : files.backend;
    const process = fork(files, backend);
    const exited = new Promise<void>((resolve) => process.on('exit', () => resolve()));
    const started: Running = { process, opened: false, exited };
    process.on('message', (message) => {
      if (running !== started) return;
      if (message.kind === 'opened') onOpened(started);
      else if (message.kind === 'broken') onBroken(started, backend, message.reason);
      else if (current?.id === message.id) {
        if (message.heard.kind === 'closed') close(current, message.heard);
        else current.onHeard(message.heard);
      }
    });
    process.on('exit', () => onBroken(started, backend, 'the process ended'));
    return started;
  }

  function onOpened(started: Running): void {
    started.opened = true;
    if (!current) return;
    const { waiting, onHeard } = current;
    current.waiting = [];
    onHeard({ kind: 'opened' });
    for (const message of waiting) started.process.postMessage(message, []);
  }

  /** A graphics card that fails a session is left alone until restart. What was said while it opened is kept. */
  function onBroken(broken: Running, backend: string, reason: string): void {
    if (running !== broken) return;
    log.warn(`[voice] listening failed on ${backend}: ${reason}`);
    running = null;
    broken.process.kill();
    const canRetry = backend !== 'cpu';
    if (!current) return;
    onCpu = true;
    if (broken.opened) close(current, { kind: 'failed', reason: STOPPED });
    else if (canRetry) running = launch(current.files);
    else close(current, { kind: 'failed', reason: NEVER_OPENED });
  }

  async function stop(): Promise<void> {
    if (current) cancel(current, { kind: 'failed', reason: STOPPED });
    clearTimeout(idle);
    const stopping = running;
    running = null;
    stopping?.process.kill();
    await stopping?.exited;
  }

  function cancel(session: Open, last: Heard = { kind: 'closed' }): void {
    send(session, { kind: 'cancel', id: session.id });
    close(session, last);
  }

  function listenForAudio(session: Open): void {
    clearTimeout(session.deadline);
    session.deadline = setTimeout(
      () => cancel(session, { kind: 'failed', reason: STOPPED }),
      NO_AUDIO_MS,
    );
  }

  function finish(session: Open): void {
    if (current !== session || session.finishing) return;
    session.finishing = true;
    send(session, { kind: 'finish', id: session.id });
    clearTimeout(session.deadline);
    session.deadline = setTimeout(() => {
      close(session, { kind: 'failed', reason: STOPPED });
      void stop();
    }, LAST_WORDS_MS);
  }

  onQuit(() => void stop());

  return {
    /** Starts listening, in place of any session already open. `quick` settles each thought as
     * early as it can, for someone waiting to be answered. */
    start(
      { id, quick = false }: { id: string; quick?: boolean },
      files: ListeningFiles,
      onHeard: (heard: Heard) => void,
    ): Session {
      if (current) cancel(current, { kind: 'failed', reason: MOVED });
      clearTimeout(idle);
      const session: Open = { id, files, onHeard, waiting: [], finishing: false };
      current = session;
      running ??= launch(files);
      if (running.opened) onHeard({ kind: 'opened' });
      send(session, { kind: 'start', id, quick });
      listenForAudio(session);
      return {
        audio(samples) {
          if (current !== session || session.finishing) return;
          send(session, { kind: 'audio', id, samples });
          listenForAudio(session);
        },
        hurry: () => send(session, { kind: 'hurry', id }),
        finish: () => finish(session),
        cancel: () => cancel(session),
      };
    },
    stop,
  };
}
