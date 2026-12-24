type Samples = Float32Array<ArrayBuffer>;
type FakeSource = { endsAt: number; onended: (() => void) | null };
/** A clip as it starts: when, how long, and its first sample. */
type Heard = { at: number; seconds: number; first: number };

const SILENCE = { duration: 0, samples: new Float32Array() };

function createFakeAudioContext() {
  const heard: Heard[] = [];
  const playing = new Set<FakeSource>();
  const context = {
    currentTime: 0,
    state: 'running',
    destination: {},
    /** What the meter reads: every sample alike. */
    loudness: 0,
    heard,
    suspend: async () => void (context.state = 'suspended'),
    resume: async () => void (context.state = 'running'),
    close: async () => void (context.state = 'closed'),
    createBuffer(_channels: number, length: number, sampleRate: number) {
      const buffer = {
        duration: length / sampleRate,
        samples: new Float32Array(),
        copyToChannel: (samples: Samples) => (buffer.samples = samples),
      };
      return buffer;
    },
    createAnalyser: () => ({
      fftSize: 0,
      connect: () => {},
      getFloatTimeDomainData: (samples: Samples) => void samples.fill(context.loudness),
    }),
    createBufferSource() {
      const source = {
        buffer: SILENCE,
        onended: null,
        endsAt: 0,
        connect: () => {},
        start(at: number) {
          const { duration, samples } = source.buffer;
          source.endsAt = at + duration;
          heard.push({ at, seconds: duration, first: samples[0] });
          playing.add(source);
        },
        stop: () => playing.delete(source),
      };
      return source;
    },
    /** Lets `seconds` pass, ending each clip in turn. */
    advance(seconds: number) {
      if (context.state !== 'running') return;
      const until = context.currentTime + seconds;
      for (;;) {
        const [next] = [...playing].sort((a, b) => a.endsAt - b.endsAt);
        if (!next || next.endsAt > until) break;
        context.currentTime = next.endsAt;
        playing.delete(next);
        next.onended?.();
      }
      context.currentTime = until;
    },
  };
  return context;
}

/** Stands in for `AudioContext`, with a clock moved by hand. `current` is the newest one made. */
export function FakeAudioContext() {
  return (FakeAudioContext.current = createFakeAudioContext());
}
FakeAudioContext.current = createFakeAudioContext();
