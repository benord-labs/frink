import { LISTENING_BLOCK, LISTENING_RATE } from '../../../../shared/types/voice/listening';
import { createResampler } from './resample';

// Runs in the audio thread, which has these globals and no window.
declare const sampleRate: number;
declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, processor: new () => AudioWorkletProcessor): void;

/** Posts `samples` once per block, and how loud it was twice as often. */
class CaptureProcessor extends AudioWorkletProcessor {
  private readonly resample = createResampler(sampleRate, LISTENING_RATE);
  private block = new Float32Array(LISTENING_BLOCK);
  private filled = 0;
  private energy = 0;

  process([[channel]]: Float32Array[][]): boolean {
    if (channel) this.resample(channel).forEach((sample) => this.add(sample));
    return true;
  }

  private add(sample: number): void {
    this.block[this.filled++] = sample;
    this.energy += sample * sample;
    if (this.filled % (LISTENING_BLOCK / 2) === 0) {
      this.port.postMessage({ loudness: Math.sqrt(this.energy / (LISTENING_BLOCK / 2)) }, []);
      this.energy = 0;
    }
    if (this.filled < LISTENING_BLOCK) return;
    this.port.postMessage({ samples: this.block }, [this.block.buffer]);
    this.block = new Float32Array(LISTENING_BLOCK);
    this.filled = 0;
  }
}

registerProcessor('frink-capture', CaptureProcessor);
