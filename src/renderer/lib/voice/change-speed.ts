type Samples = Float32Array<ArrayBuffer>;

/** How far apart windows are laid down, and how far each may shift to line up with the last. */
const HOP_SECONDS = 0.015;
const REACH_SECONDS = 0.008;
/** Compare every third sample: enough to line up a voice, at a ninth of the work. */
const STEP = 3;

/** How badly the sound at `a` and the sound at `b` differ over one hop. */
function mismatch(input: Samples, a: number, b: number, hop: number): number {
  let sum = 0;
  for (let i = 0; i < hop; i += STEP) sum += Math.abs((input[a + i] ?? 0) - (input[b + i] ?? 0));
  return sum;
}

/** Where near `target` the sound best carries on from `previous`. */
function bestMatch(input: Samples, target: number, previous: number, hop: number, reach: number) {
  let best = target;
  let least = Infinity;
  for (let at = Math.max(0, target - reach); at <= target + reach; at += STEP) {
    const difference = mismatch(input, at, previous, hop);
    if (difference >= least) continue;
    least = difference;
    best = at;
  }
  return best;
}

/** Speech made `speed` times faster at the same pitch: overlapping windows, lined up by waveform. */
export function changeSpeed(input: Samples, sampleRate: number, speed: number): Samples {
  if (speed === 1) return input;
  const hop = Math.round(sampleRate * HOP_SECONDS);
  const reach = Math.round(sampleRate * REACH_SECONDS);
  const output = new Float32Array(Math.ceil(input.length / speed));
  let from = 0;
  for (let at = 0; at < output.length; at += hop) {
    if (at > 0) from = bestMatch(input, Math.round(at * speed), from + hop, hop, reach);
    for (let i = 0; i < hop * 2 && at + i < output.length; i += 1) {
      const weight = 0.5 - 0.5 * Math.cos((Math.PI * i) / hop);
      output[at + i] += (input[from + i] ?? 0) * weight;
    }
  }
  return output;
}
