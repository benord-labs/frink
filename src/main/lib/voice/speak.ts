import type { VoiceChunk, VoiceEnd } from '../../../shared/types/voice';
import { captureContained } from '../sentry';
import { plainReason, type Speech, VoiceError } from './speech';

/** Where a request's audio goes. `isOpen` turns false once its window has closed. */
export type Listener = {
  isOpen: () => boolean;
  chunk: (chunk: VoiceChunk) => void;
  end: (end: VoiceEnd) => void;
};
/** Sentences to read: a finished text's, or a reply's as they are written. */
export type Sentences = Iterable<string> | AsyncIterable<string>;
type Reading = { id: string; sentences: Sentences };
export type SaySentence = (sentence: string, signal: AbortSignal) => Promise<Speech>;

/** Reads one request at a time, sentence by sentence; a new request ends the one before it. */
export function createSpeaker() {
  let current: { id: string; controller: AbortController } | null = null;

  async function read(
    { id, sentences }: Reading,
    say: SaySentence,
    listener: Listener,
    signal: AbortSignal,
  ): Promise<void> {
    let error: string | null = null;
    try {
      let index = 0;
      for await (const sentence of sentences) {
        if (signal.aborted) break;
        const speech = await say(sentence, signal);
        if (signal.aborted || !listener.isOpen()) break;
        listener.chunk({ id, index, ...speech });
        index += 1;
      }
    } catch (cause) {
      if (!signal.aborted) {
        error = plainReason(cause, 'The voice stopped. Try again.');
        // The others already say what the person can do about them.
        if (!(cause instanceof VoiceError)) captureContained(cause, { surface: 'voice' });
      }
    }
    if (current?.id === id) current = null;
    if (listener.isOpen()) listener.end({ id, error });
  }

  return {
    speak(request: Reading, say: SaySentence, listener: Listener): Promise<void> {
      current?.controller.abort();
      const controller = new AbortController();
      current = { id: request.id, controller };
      return read(request, say, listener, controller.signal);
    },
    /** Without an id, stops whatever is being read. */
    stop(id = current?.id): void {
      if (current && current.id === id) current.controller.abort();
    },
  };
}
