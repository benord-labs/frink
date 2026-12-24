import { atom, useAtomValue } from 'jotai';
import { selectAtom } from 'jotai/utils';
import { useEffect, useMemo } from 'react';
import { splitSentences } from '../../../shared/lib/voice';
import { TALK_STARTED } from '../../../shared/types/talk';
import {
  VOICE_CHUNK,
  VOICE_END,
  type VoiceChunk,
  type VoiceEnd,
  type VoiceSettings,
} from '../../../shared/types/voice';
import { activeOverlayAtom } from '../atoms';
import { appStore } from '../jotai-store';
import { trpcClient } from '../trpc';
import { createPcmPlayer } from './pcm-player';
import type { Playback, PlaybackEvents } from './playback';
import { installedVoices, playSystemVoice } from './system-voice';

type ReadingTarget = {
  /** The reply being read, or the sample in Settings. */
  messageId: string;
  /** The chat whose composer holds the player; null for the sample in Settings. */
  subChatId: string | null;
};
export type Reading = ReadingTarget &
  (
    | {
        status: 'loading' | 'playing' | 'paused';
        /** Which sentence of the text is being heard. */
        sentence: number;
      }
    | { status: 'failed'; error: string }
  );

/** What this window is reading aloud; one thing at a time. */
const readingAtom = atom<Reading | null>(null);

let playback: Playback | null = null;
/** Ties work still under way to the reading that began it, so a stopped one changes nothing. */
let activeId: string | null = null;
let offTalk = () => {};

/** Plays the audio main makes for a natural or ElevenLabs voice. */
function playFromMain(
  id: string,
  text: string,
  speed: number,
  { onError, ...events }: PlaybackEvents,
): Playback {
  const player = createPcmPlayer(speed, events);
  const offChunk = window.desktopApi.on(VOICE_CHUNK, (data) => {
    // SAFETY: main sends only VoiceChunk on this channel.
    const chunk = data as VoiceChunk;
    if (chunk.id === id) player.add(chunk);
  });
  const offEnd = window.desktopApi.on(VOICE_END, (data) => {
    // SAFETY: main sends only VoiceEnd on this channel.
    const end = data as VoiceEnd;
    if (end.id !== id) return;
    unsubscribe();
    if (end.error) onError(end.error);
    else player.end();
  });
  const unsubscribe = () => {
    offChunk();
    offEnd();
  };
  trpcClient.voice.speak.mutate({ id, text }).catch((error: Error) => onError(error.message));
  return {
    ...player,
    stop() {
      unsubscribe();
      player.stop();
      trpcClient.voice.stop.mutate({ id }).catch(() => {});
    },
  };
}

async function play(id: string, markdown: string, events: PlaybackEvents): Promise<void> {
  const sentences = splitSentences(markdown);
  if (sentences.length === 0) throw new Error('There is nothing to read aloud here.');
  // Left on, it would be heard as the person's own words.
  offTalk = window.desktopApi.on(TALK_STARTED, stopReading);
  // The other way round, Talk ends before any of this can be heard.
  await trpcClient.talk.giveWay.mutate();
  const settings: VoiceSettings = await trpcClient.voice.settings.query();
  const voices = settings.engine === 'system' ? await installedVoices() : null;
  if (id !== activeId) return;
  if (!voices) {
    playback = playFromMain(id, markdown, settings.speed, events);
    return;
  }
  if (voices.length === 0) {
    throw new Error('This computer has no voices installed. Choose another in Settings → Voice.');
  }
  const voice = voices.find(({ voiceURI }) => voiceURI === settings.voices.system) ?? null;
  playback = playSystemVoice(sentences, { ...events, voice, speed: settings.speed });
}

export function stopReading(): void {
  activeId = null;
  offTalk();
  playback?.stop();
  playback = null;
  appStore.set(readingAtom, null);
}

/** Written when a window starts reading, which tells Frink's other windows to stop. */
const LAST_READING_KEY = 'voice:lastReading';
window.addEventListener('storage', ({ key }) => {
  if (key === LAST_READING_KEY) stopReading();
});

/** Reads `markdown` aloud, in place of anything already being read in any window. */
export function startReading(target: ReadingTarget, markdown: string): void {
  stopReading();
  const id = crypto.randomUUID();
  localStorage.setItem(LAST_READING_KEY, id);
  activeId = id;
  appStore.set(readingAtom, { ...target, status: 'loading', sentence: 0 });
  const onError = (error: string) => {
    if (id !== activeId) return;
    stopReading();
    appStore.set(readingAtom, { ...target, status: 'failed', error });
  };
  play(id, markdown, {
    onStart: () =>
      appStore.set(readingAtom, (now) =>
        now?.status === 'loading' ? { ...now, status: 'playing' } : now,
      ),
    onSentence: (sentence) =>
      appStore.set(readingAtom, (now) =>
        now && now.status !== 'failed' && now.sentence !== sentence ? { ...now, sentence } : now,
      ),
    onFinish: () => {
      playback = null;
      stopReading();
    },
    onError,
  }).catch((error: Error) => onError(error.message));
}

/** Pauses what is playing, or carries on from where it paused. */
export function togglePause(): void {
  const reading = appStore.get(readingAtom);
  if (!playback || !reading) return;
  if (reading.status === 'playing') {
    playback.pause();
    appStore.set(readingAtom, { ...reading, status: 'paused' });
  } else if (reading.status === 'paused') {
    playback.resume();
    appStore.set(readingAtom, { ...reading, status: 'playing' });
  }
}

/** Written when a window starts dictating, which tells Frink's other windows to stop reading. */
const LAST_DICTATION_KEY = 'voice:lastDictation';
window.addEventListener('storage', ({ key }) => {
  if (key === LAST_DICTATION_KEY) stopReading();
});

/** Stops what any window is reading, for someone about to dictate. */
export function stopReadingEverywhere(): void {
  stopReading();
  localStorage.setItem(LAST_DICTATION_KEY, crypto.randomUUID());
}

/** Calls `onStart` whenever a reading starts, in this window or another. */
export function onReadingStart(onStart: () => void): () => void {
  const offHere = appStore.sub(readingAtom, () => {
    if (appStore.get(readingAtom)?.status === 'loading') onStart();
  });
  const onStorage = ({ key }: StorageEvent) => {
    if (key === LAST_READING_KEY) onStart();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    offHere();
    window.removeEventListener('storage', onStorage);
  };
}

export function setReadingSpeed(speed: number): void {
  playback?.setSpeed(speed);
}

/** The reading whose reply or sample is `messageId`, or null. */
export function useReading(messageId: string): Reading | null {
  const own = useMemo(
    () => selectAtom(readingAtom, (reading) => (reading?.messageId === messageId ? reading : null)),
    [messageId],
  );
  return useAtomValue(own, { store: appStore });
}

/** What is being read in this chat, or null. Leaving or covering the chat stops it. */
export function useChatReading(subChatId: string): Reading | null {
  const covered = useAtomValue(activeOverlayAtom) !== null;
  useEffect(() => {
    if (covered) return;
    return () => {
      if (appStore.get(readingAtom)?.subChatId === subChatId) stopReading();
    };
  }, [subChatId, covered]);
  const reading = useAtomValue(readingAtom, { store: appStore });
  return reading?.subChatId === subChatId ? reading : null;
}
