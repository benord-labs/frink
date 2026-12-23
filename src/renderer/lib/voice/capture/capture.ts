import workletUrl from './capture-worklet?worker&url';

type MicrophoneEvents = {
  /** Always LISTENING_BLOCK samples at LISTENING_RATE. */
  onBlock: (samples: Float32Array) => void;
  /** How loud it is, from 0 to 1, twice per block. */
  onLevel: (level: number) => void;
  /** The microphone went away. */
  onLost: () => void;
};

export type Microphone = {
  /** Keeps the end of the last word, then lets the microphone go. */
  stop: () => Promise<void>;
  /** Lets the microphone go at once. */
  release: () => void;
};

/** What the worklet posts. */
type FromWorklet = { samples: Float32Array } | { loudness: number };

/** Longer than one block, so everything said before a stop has been handed over. */
const TAIL_MS = 250;
const QUIETEST_DB = -55;

/** Loudness as people hear it: 0 for a quiet room, 1 for a raised voice. */
const levelOf = (loudness: number): number =>
  Math.max(0, Math.min(1, 1 - (20 * Math.log10(loudness + 1e-9) + 15) / (QUIETEST_DB + 15)));

/** Opens the computer's chosen microphone. Rejects when there is none that can be used. */
export async function openMicrophone(events: MicrophoneEvents): Promise<Microphone> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
  });
  const [track] = stream.getAudioTracks();
  // At its own rate: a context made for 16 kHz can hear only silence on a Mac.
  const context = new AudioContext();
  const release = () => {
    track.stop();
    if (context.state !== 'closed') void context.close();
  };
  try {
    await Promise.all([context.resume(), context.audioWorklet.addModule(workletUrl)]);
    const capture = new AudioWorkletNode(context, 'frink-capture', {
      channelCount: 1,
      channelCountMode: 'explicit',
    });
    capture.port.onmessage = ({ data }: MessageEvent<FromWorklet>) => {
      if ('samples' in data) events.onBlock(data.samples);
      else events.onLevel(levelOf(data.loudness));
    };
    context.createMediaStreamSource(stream).connect(capture);
    // Silent, but only a node that leads somewhere is run.
    capture.connect(context.destination);
    // Unplugged before anyone was told of it.
    if (track.readyState === 'ended') throw new Error('The microphone was disconnected.');
  } catch (error) {
    release();
    throw error;
  }
  track.addEventListener('ended', events.onLost);
  return {
    release,
    async stop() {
      await new Promise((resolve) => setTimeout(resolve, TAIL_MS));
      release();
    },
  };
}
