import type { VoiceChunk } from '../../../shared/types/voice';
import { changeSpeed } from './change-speed';
import type { Playback, PlaybackEvents } from './playback';

/** `index` is its sentence; `madeAt` is the speed the voice already spoke it at. */
type Clip = {
  index: number;
  samples: Float32Array<ArrayBuffer>;
  sampleRate: number;
  madeAt: number;
};
type Scheduled = { clip: Clip; source: AudioBufferSourceNode; startsAt: number; endsAt: number };

/** Clips handed to the audio clock ahead of time, so one starts exactly as the last ends. */
const AHEAD = 2;

type PcmPlayer = Playback & {
  add: (chunk: Omit<VoiceChunk, 'id'>) => void;
  /** No more audio is coming: finish once everything added has played. */
  end: () => void;
  /** How loud it is right now, from 0 to 1. */
  level: () => number;
};

/** Plays 16-bit mono audio in the order it is added, with no gap, at any speed. `onPlayed` runs as
 * each clip ends. */
export function createPcmPlayer(
  initialSpeed: number,
  {
    onStart,
    onSentence,
    onFinish,
    onPlayed,
  }: Omit<PlaybackEvents, 'onError'> & { onPlayed?: () => void },
): PcmPlayer {
  const context = new AudioContext();
  const meter = context.createAnalyser();
  meter.fftSize = 1024;
  meter.connect(context.destination);
  const heard = new Float32Array(meter.fftSize);
  let speed = initialSpeed;
  let waiting: Clip[] = [];
  let scheduled: Scheduled[] = [];
  let ended = false;

  function play(clip: Clip): void {
    const samples = changeSpeed(clip.samples, clip.sampleRate, speed / clip.madeAt);
    const buffer = context.createBuffer(1, samples.length, clip.sampleRate);
    buffer.copyToChannel(samples, 0);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(meter);
    source.onended = () => {
      scheduled.shift();
      onPlayed?.();
      fill();
    };
    const startsAt = Math.max(context.currentTime, scheduled.at(-1)?.endsAt ?? 0);
    source.start(startsAt);
    scheduled.push({ clip, source, startsAt, endsAt: startsAt + buffer.duration });
  }

  function fill(): void {
    for (const clip of waiting.splice(0, AHEAD - scheduled.length)) play(clip);
    if (scheduled[0]) onSentence(scheduled[0].clip.index);
    if (ended && scheduled.length === 0) {
      void context.close();
      onFinish();
    }
  }

  function unschedule(): void {
    for (const { source } of scheduled) {
      source.onended = null;
      source.stop();
    }
    scheduled = [];
  }

  return {
    add({ index, pcm, sampleRate, speed: madeAt }) {
      if (pcm.byteLength === 0) return;
      const samples = Float32Array.from(new Int16Array(pcm), (value) => value / 32_768);
      waiting.push({ index, samples, sampleRate, madeAt });
      fill();
      onStart();
    },
    end() {
      ended = true;
      fill();
    },
    pause: () => void context.suspend(),
    resume: () => void context.resume(),
    stop() {
      unschedule();
      void context.close();
    },
    level() {
      meter.getFloatTimeDomainData(heard);
      const power = heard.reduce((sum, value) => sum + value * value, 0) / heard.length;
      // Spoken words sit around -18 dB, so this fills most of the range without clipping it.
      return Math.min(1, Math.sqrt(power) * 5);
    },
    setSpeed(next) {
      const unplayed = scheduled.map(({ clip, startsAt }) => {
        const heard = Math.max(0, context.currentTime - startsAt);
        const played = heard * (speed / clip.madeAt);
        return { ...clip, samples: clip.samples.subarray(Math.round(played * clip.sampleRate)) };
      });
      unschedule();
      waiting = [...unplayed.filter(({ samples }) => samples.length > 0), ...waiting];
      speed = next;
      fill();
    },
  };
}
