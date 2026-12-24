import type { TalkState } from '../../../../shared/types/talk';
import { VOICE_CHUNK, type VoiceChunk } from '../../../../shared/types/voice';
import { type Microphone, openMicrophone } from '../../voice/capture/capture';
import { createPcmPlayer } from '../../voice/pcm-player';

type AudioEvents = {
  /** The microphone can be heard, or cannot be used any more. */
  onMicrophone: (isOpen: boolean) => void;
  /** The sentence at `index` of this request has been played. */
  onPlayed: (id: string, index: number) => void;
};

type Listening = { id: string; microphone: Microphone | null };
/** The voice request being played. Its player starts with its first audio. */
type Playing = { id: string; player: ReturnType<typeof createPcmPlayer> | null; played: number };

/** Quieter than any speech in 16-bit audio. */
const QUIET = 300;
const LEAD_S = 0.04;
const TAIL_S = 0.25;

/** One sentence without most of the silence a voice leaves around it, which adds up to a second.
 * One with no sound becomes a short silence, so it still waits for its turn. */
function trimmed({ pcm, sampleRate }: VoiceChunk): ArrayBuffer {
  const samples = new Int16Array(pcm.byteLength ? pcm : new ArrayBuffer(sampleRate));
  const isSpoken = (sample: number) => Math.abs(sample) > QUIET;
  const from = samples.findIndex(isSpoken) - LEAD_S * sampleRate;
  const to = samples.findLastIndex(isSpoken) + TAIL_S * sampleRate;
  return samples.slice(Math.max(0, from), to).buffer;
}

/** Both sides of the conversation as sound: the microphone, and Frink's voice. Kept outside React,
 * so an interruption silences Frink without waiting for a render. */
export function createTalkAudio({ onMicrophone, onPlayed }: AudioEvents) {
  let listening: Listening | null = null;
  let playing: Playing | null = null;
  let isPaused = false;
  let level = 0;
  let onSound = () => {};

  function listenTo(id: string | null): void {
    if (listening?.id === id || (!listening && !id)) return;
    listening?.microphone?.release();
    listening = null;
    level = 0;
    if (!id) return;
    const opening: Listening = { id, microphone: null };
    listening = opening;
    const isCurrent = () => listening === opening;
    openMicrophone({
      onBlock: (samples) => window.desktopApi.listening.sendAudio(id, samples),
      onLevel(next) {
        level = next;
        onSound();
      },
      onLost: () => isCurrent() && onMicrophone(false),
    }).then(
      (microphone) => {
        if (!isCurrent()) return microphone.release();
        opening.microphone = microphone;
        onMicrophone(true);
      },
      () => isCurrent() && onMicrophone(false),
    );
  }

  function playFrom(id: string | null): void {
    if (playing?.id === id || (!playing && !id)) return;
    playing?.player?.stop();
    playing = id ? { id, player: null, played: 0 } : null;
  }

  function add(chunk: VoiceChunk): void {
    const current = playing;
    if (current?.id !== chunk.id) return;
    const onClip = () => onPlayed(current.id, current.played++);
    if (!current.player) {
      current.player = createPcmPlayer(chunk.speed, {
        onStart: () => undefined,
        onFinish: () => undefined,
        onSentence: () => undefined,
        onPlayed: onClip,
      });
      if (isPaused) current.player.pause();
    }
    current.player.add({ ...chunk, pcm: trimmed(chunk) });
  }

  const offChunk = window.desktopApi.on(VOICE_CHUNK, (data) => {
    // SAFETY: main sends only VoiceChunk on this channel.
    add(data as VoiceChunk);
  });

  return {
    /** Does what the newest state asks: which microphone session, which voice, and whether it waits. */
    follow({ phase, microphone, speech }: TalkState): void {
      listenTo(microphone);
      playFrom(speech);
      const pauses = phase === 'paused';
      if (pauses === isPaused) return;
      isPaused = pauses;
      if (pauses) playing?.player?.pause();
      else playing?.player?.resume();
    },
    /** How loud the person is, or Frink. */
    levelOf: (who: 'you' | 'frink'): number =>
      who === 'you' ? level : (playing?.player?.level() ?? 0),
    /** Runs `listener` whenever the microphone reports, so a still picture knows when to move. */
    setOnSound(listener: () => void): void {
      onSound = listener;
    },
    stop(): void {
      offChunk();
      listenTo(null);
      playFrom(null);
    },
  };
}

export type TalkAudio = ReturnType<typeof createTalkAudio>;
