import { randomUUID } from 'node:crypto';
import type { VoiceChunk, VoiceEnd } from '../../../../shared/types/voice';

/** Time to read one sentence on screen, when there is no voice to say it. */
const READ_MS = 700;
const READ_WORD_MS = 270;

type VoiceListener = {
  isOpen: () => boolean;
  chunk: (chunk: VoiceChunk) => void;
  end: (end: VoiceEnd) => void;
};
type SpeechDeps = {
  /** False when no voice is ready. */
  speak: (id: string, sentences: AsyncIterable<string>, listener: VoiceListener) => boolean;
  stop: (id: string) => void;
  isOpen: () => boolean;
  play: (chunk: VoiceChunk) => void;
  /** This sentence is being heard, or read, now. */
  onSaying: (text: string) => void;
  /** Everything given so far has been heard. */
  onSaid: () => void;
  /** Whether the voice is heard. Without one, the sentences go on, on screen only. */
  onVoice: (voice: VoiceHeard) => void;
};
export type VoiceHeard = 'heard' | 'stopped' | 'none';

/** What Frink is saying: sentences in, one request to the voice until all of them were heard. */
type Saying = {
  id: string;
  sentences: string[];
  played: number;
  open: boolean;
  silent: boolean;
  wake: () => void;
};

export function createSpeech(deps: SpeechDeps) {
  let saying: Saying | null = null;
  let isPaused = false;
  let reading: NodeJS.Timeout | undefined;

  async function* sentencesOf(current: Saying): AsyncGenerator<string> {
    for (let at = 0; current.open;) {
      if (at < current.sentences.length) yield current.sentences[at++];
      else await new Promise<void>((resolve) => (current.wake = resolve));
    }
  }

  function begin(): Saying {
    const current: Saying = {
      id: randomUUID(),
      sentences: [],
      played: 0,
      open: true,
      silent: false,
      wake: () => {},
    };
    saying = current;
    current.silent = !deps.speak(current.id, sentencesOf(current), {
      isOpen: () => current.open && deps.isOpen(),
      chunk(chunk) {
        deps.onVoice('heard');
        deps.play(chunk);
      },
      end() {
        // Ended by something else that wanted the voice, such as Read aloud, or by a failure.
        if (!current.open) return;
        current.silent = true;
        deps.onVoice('stopped');
        read();
      },
    });
    if (current.silent) deps.onVoice('none');
    return current;
  }

  /** Without a voice, each sentence stays on screen for as long as it takes to read. */
  function read(): void {
    clearTimeout(reading);
    const current = saying;
    const text = current?.sentences[current.played];
    if (!current?.silent || isPaused || !text) return;
    const ms = READ_MS + text.split(' ').length * READ_WORD_MS;
    reading = setTimeout(() => played(current.id, current.played), ms);
  }

  /** Lets the request go. The next sentence asks for the voice afresh, so losing it once is not for good. */
  function finish(current: Saying): void {
    saying = null;
    clearTimeout(reading);
    current.open = false;
    current.wake();
  }

  /** The panel has finished playing a sentence. */
  function played(id: string, index: number): void {
    const current = saying;
    if (current?.id !== id || index !== current.played) return;
    current.played += 1;
    const next = current.sentences[current.played];
    if (!next) {
      finish(current);
      return deps.onSaid();
    }
    deps.onSaying(next);
    read();
  }

  return {
    /** The request whose audio the panel plays now. */
    id: (): string | null => (saying && !saying.silent ? saying.id : null),
    say(text: string): void {
      const current = saying ?? begin();
      current.sentences.push(text);
      current.wake();
      if (current.played < current.sentences.length - 1) return;
      deps.onSaying(text);
      read();
    },
    pause(): void {
      isPaused = true;
      clearTimeout(reading);
    },
    resume(): void {
      if (!isPaused) return;
      isPaused = false;
      read();
    },
    played,
    /** Stops at once. Gives back what had been heard, or null when nothing was left unsaid. */
    hush(): string | null {
      const current = saying;
      isPaused = false;
      if (!current) return null;
      finish(current);
      deps.stop(current.id);
      return current.sentences.slice(0, current.played).join(' ');
    },
  };
}
