import * as Sentry from '@sentry/electron/renderer';
import type { Voice } from '../../../shared/types/voice';
import type { Playback, PlaybackEvents } from './playback';

/** Chromium gives an empty list until it has asked the computer for its voices. */
export async function installedVoices(): Promise<SpeechSynthesisVoice[]> {
  const voices = speechSynthesis.getVoices();
  if (voices.length > 0) return voices;
  await new Promise((resolve) => {
    speechSynthesis.addEventListener('voiceschanged', resolve, { once: true });
    setTimeout(resolve, 1_000);
  });
  return speechSynthesis.getVoices();
}

const language = (tag: string): string => tag.split(/[-_]/)[0].toLowerCase();

/** The computer's voices in the person's own language, or all of them when it has none. */
export async function systemVoices(): Promise<Voice[]> {
  const voices = await installedVoices();
  const own = voices.filter(({ lang }) => language(lang) === language(navigator.language));
  return (own.length > 0 ? own : voices).map(({ voiceURI, name, lang }) => ({
    id: voiceURI,
    name,
    detail: lang,
  }));
}

type SystemVoiceOptions = PlaybackEvents & {
  /** The voice to read with; null for the computer's own choice. */
  voice: SpeechSynthesisVoice | null;
  speed: number;
};

/** Reads with one of the computer's voices, a sentence at a time: Chromium stops part way
 *  through long text. A new speed starts at the next sentence. */
export function playSystemVoice(
  sentences: readonly string[],
  { voice, speed: initialSpeed, onStart, onSentence, onFinish, onError }: SystemVoiceOptions,
): Playback {
  let speed = initialSpeed;

  function read(index: number): SpeechSynthesisUtterance {
    const utterance = new SpeechSynthesisUtterance(sentences[index]);
    utterance.voice = voice;
    utterance.rate = speed;
    utterance.onstart = () => {
      onStart();
      onSentence(index);
    };
    utterance.onend = () => {
      if (index + 1 < sentences.length) current = read(index + 1);
      else onFinish();
    };
    utterance.onerror = ({ error }) => {
      Sentry.captureException(new Error(`System voice failed: ${error}`), {
        tags: { surface: 'voice' },
      });
      onError("Your computer's voice stopped working. Try again.");
    };
    speechSynthesis.speak(utterance);
    return utterance;
  }
  let current = read(0);

  return {
    pause: () => speechSynthesis.pause(),
    resume: () => speechSynthesis.resume(),
    stop() {
      current.onstart = null;
      current.onend = null;
      current.onerror = null;
      speechSynthesis.cancel();
      // A pause outlives the cancel and would silence the next reading.
      speechSynthesis.resume();
    },
    setSpeed(next) {
      speed = next;
    },
  };
}
