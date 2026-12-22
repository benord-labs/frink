import { halveText } from '../../../../shared/lib/voice/halve-text';
import type { Speech } from '../speech';
import type { SpeechModel } from './audio-cpp';
import type { SpeechJob } from './engine';
import { languageOf } from './voices';

type Part = ReturnType<SpeechModel['speak']>;

/** The model refuses text over its length limit, so that text is spoken in halves. */
function partsOf(model: SpeechModel, text: string, job: SpeechJob): Part[] {
  try {
    const options = { voice_id: job.voice, speed: String(job.speed) };
    return [model.speak(text, languageOf(job.voice), options)];
  } catch (error) {
    const halves = /exceeds \d+ symbols/.test(String(error)) && halveText(text);
    if (!halves) throw error;
    return halves.flatMap((half) => partsOf(model, half, job));
  }
}

/** 16-bit mono, with anything out of range clipped. */
function toPcm({ samples, channels }: Part): Int16Array {
  return Int16Array.from({ length: samples.length / channels }, (_, frame) => {
    let sum = 0;
    for (let channel = 0; channel < channels; channel++) sum += samples[frame * channels + channel];
    return Math.max(-1, Math.min(1, sum / channels || 0)) * 0x7fff;
  });
}

/** One job's text as one piece of audio. */
export function sayAll(model: SpeechModel, job: SpeechJob): Speech {
  const parts = partsOf(model, job.text, job);
  const pieces = parts.map(toPcm);
  const pcm = new Int16Array(pieces.reduce((length, piece) => length + piece.length, 0));
  let at = 0;
  for (const piece of pieces) {
    pcm.set(piece, at);
    at += piece.length;
  }
  return { pcm: pcm.buffer, sampleRate: parts[0].sampleRate, speed: job.speed };
}
