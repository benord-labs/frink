import { availableParallelism } from 'node:os';
import { z } from 'zod';
import { LISTENING_BLOCK, LISTENING_RATE } from '../../../../shared/types/voice/listening';
import { openEngine } from '../local/audio-cpp';
import type { Activity, Ears } from './hearing';

export type ListeningPaths = {
  library: string;
  activity: string;
  turn: string;
  words: string;
};

const turnSchema = z.object({ complete: z.boolean() });

/** The part of a session the turn model was trained on. */
const TURN_SAMPLES = 8 * LISTENING_RATE;

type Engine = ReturnType<typeof openEngine>;
type Session = ReturnType<Engine['session']>;

/** Runs `session` once over `samples` and reads its answer with `read`. */
function runOver<T>(
  { native, check }: Engine,
  session: Session,
  samples: Float32Array,
  read: (result: Session) => T,
): T {
  const request = native.requestCreate();
  const result = [null];
  try {
    check(native.requestSetAudio(request, samples, samples.length, LISTENING_RATE, 1), 'audio');
    check(native.sessionRun(session, request, result), 'listening');
    return read(result[0]);
  } finally {
    if (result[0]) native.resultFree(result[0]);
    native.requestFree(request);
  }
}

/** Follows speech in one stream of blocks, from its first sample. */
function followActivity({ native, check }: Engine, session: Session): Ears['activity'] {
  const request = native.requestCreate();
  // The stream refuses to start without an example of what it will be given.
  const silence = new Float32Array(LISTENING_BLOCK);
  check(native.requestSetAudio(request, silence, silence.length, LISTENING_RATE, 1), 'audio');
  check(native.streamStart(session, request), 'activity start');
  native.requestFree(request);
  let heard = 0;
  return (block) => {
    const event = [null];
    check(
      native.streamPush(session, block, block.length, LISTENING_RATE, 1, heard, event),
      'activity',
    );
    heard += block.length;
    if (!event[0]) return [];
    const found: Activity[] = [];
    for (let index = 0; index < Number(native.activityCount(event[0])); index++) {
      const [kind, at] = [[0], [0]];
      check(native.activity(event[0], index, kind, at, [0]), 'activity read');
      if (kind[0] === 0) found.push({ kind: 'start', at: Number(at[0]) });
      if (kind[0] === 1) found.push({ kind: 'end', at: Number(at[0]) });
    }
    native.eventFree(event[0]);
    return found;
  };
}

/** Loads the three models; the result makes fresh ears for each session. */
export function openListeningModels(paths: ListeningPaths, backend: string): () => Ears {
  const engine = openEngine(paths.library);
  const { native, check } = engine;
  const threads = Math.max(1, Math.min(8, availableParallelism() - 1));
  // Small and always running, so it is quickest where the audio already is.
  const activity = engine.session(paths.activity, 'vad', 'streaming', 'cpu', 2);
  // More threads than two slow this one down on a busy processor.
  const turn = engine.session(paths.turn, 'turn', 'offline', backend, 2);
  const words = engine.session(paths.words, 'asr', 'offline', backend, threads);
  return () => ({
    activity: followActivity(engine, activity),
    transcribe: (samples) =>
      runOver(engine, words, samples, (result) => {
        const text = [''];
        check(native.resultText(result, text, ['']), 'words');
        return text[0];
      }),
    isFinished: (samples) =>
      runOver(engine, turn, samples.slice(-TURN_SAMPLES), (result) => {
        const answer = [''];
        check(native.resultSchema(result, [''], answer), 'turn');
        return turnSchema.parse(JSON.parse(answer[0])).complete;
      }),
    now: () => performance.now(),
  });
}
