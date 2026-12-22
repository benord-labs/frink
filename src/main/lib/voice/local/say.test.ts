import { describe, expect, it } from 'vitest';
import type { SpeechModel } from './audio-cpp';
import { sayAll } from './say';

const job = { text: 'One, two. Three, four.', voice: 'bm_george', speed: 1.2 };

describe('sayAll', () => {
  it('mixes to 16-bit mono, clips, and reads a voice in its own language', () => {
    const asked: unknown[] = [];
    const model: SpeechModel = {
      speak: (...args) => {
        asked.push(args);
        return { samples: Float32Array.of(0.5, 0.5, 3, 3, -1, 1), sampleRate: 24_000, channels: 2 };
      },
    };
    const { pcm, sampleRate, speed } = sayAll(model, job);
    expect([...new Int16Array(pcm)]).toEqual([16_383, 32_767, 0]);
    expect(sampleRate).toBe(24_000);
    expect(speed).toBe(1.2);
    expect(asked).toEqual([[job.text, 'en-gb', { voice_id: 'bm_george', speed: '1.2' }]]);
  });

  it('speaks text over the model’s limit in halves, as one piece of audio', () => {
    const spoken: string[] = [];
    const model: SpeechModel = {
      speak: (text) => {
        if (text.length > 12) throw new Error('input exceeds 510 symbols');
        spoken.push(text);
        return { samples: new Float32Array(text.length), sampleRate: 24_000, channels: 1 };
      },
    };
    const { pcm } = sayAll(model, job);
    expect(spoken.join('')).toBe(job.text);
    expect(new Int16Array(pcm)).toHaveLength(job.text.length);
  });

  it('passes on any other failure', () => {
    const model: SpeechModel = {
      speak: () => {
        throw new Error('out of memory');
      },
    };
    expect(() => sayAll(model, job)).toThrow('out of memory');
  });
});
