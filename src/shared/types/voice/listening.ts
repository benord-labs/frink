/** Audio reaches the listening model as one channel at this rate, in blocks of this many samples. */
export const LISTENING_RATE = 16_000;
export const LISTENING_BLOCK = 2_560;

/**
 * What one listening session hears. Every `speech` is answered by `final` with `more` false, or by
 * `quiet`. The last event is always one `closed` or one `failed`.
 */
export type Heard =
  /** The model is ready. Audio sent before this was kept, so nothing said early is lost. */
  | { kind: 'opened' }
  /** Someone began to speak. */
  | { kind: 'speech' }
  /** The words so far since the last `final`; replaces the previous `live`. */
  | { kind: 'live'; text: string }
  /** Settled words, in place of any `live`. `more` means a long thought was cut and goes on. */
  | { kind: 'final'; text: string; more: boolean }
  /** The speech ended with no words, or with none since a `final` that had `more`. */
  | { kind: 'quiet' }
  | { kind: 'closed' }
  /** `reason` is a plain sentence for the person. */
  | { kind: 'failed'; reason: string };

/**
 * `download`: the model is not here yet, or cannot run on this computer; its state says which.
 * `blocked`: the computer keeps the microphone from Frink.
 */
export type ListeningStart = 'started' | 'download' | 'blocked';

export type ListeningAudio = { id: string; samples: Float32Array };
export type ListeningHeard = { id: string; heard: Heard };

export const LISTENING_AUDIO = 'listening:audio';
export const LISTENING_HEARD = 'listening:heard';
export type ListeningChannel = typeof LISTENING_HEARD;
