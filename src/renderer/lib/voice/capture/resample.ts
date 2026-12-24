// Adapted from Orca's streaming resampler (MIT, see THIRD_PARTY_LICENSES.md).

/** Kernel zero crossings per side; 16 with a Blackman window keeps aliases below about -70 dB. */
const ZERO_CROSSINGS = 16;
const STEPS_PER_CROSSING = 256;
/** Cutoff as a share of the lower Nyquist rate, leaving room for the filter's transition band. */
const ROLLOFF = 0.9;

function buildKernel(): Float32Array {
  const length = ZERO_CROSSINGS * STEPS_PER_CROSSING;
  // One trailing zero lets the interpolation read past the last tap.
  const kernel = new Float32Array(length + 2);
  kernel[0] = 1;
  for (let index = 1; index <= length; index++) {
    const x = Math.PI * (index / STEPS_PER_CROSSING);
    const r = Math.PI * (index / length);
    kernel[index] = (Math.sin(x) / x) * (0.42 + 0.5 * Math.cos(r) + 0.08 * Math.cos(2 * r));
  }
  return kernel;
}

const KERNEL = buildKernel();

/** Changes the rate of a continuous stream that comes in blocks of any size. */
export function createResampler(from: number, to: number): (input: Float32Array) => Float32Array {
  if (from === to) return (input) => input;
  const step = from / to;
  const scale = Math.min(1, to / from) * ROLLOFF;
  const halfWidth = ZERO_CROSSINGS / scale;
  // Leading zeros put the first output on the first input sample.
  let history = new Float32Array(Math.ceil(halfWidth));
  /** Where in `history` the next output sample falls. */
  let position = history.length;

  function sampleAt(center: number): number {
    let sum = 0;
    for (let at = Math.ceil(center - halfWidth); at <= center + halfWidth; at++) {
      const place = Math.abs(center - at) * scale * STEPS_PER_CROSSING;
      const index = Math.floor(place);
      const tap = KERNEL[index] + (place - index) * (KERNEL[index + 1] - KERNEL[index]);
      sum += history[at] * tap;
    }
    return sum * scale;
  }

  return (input) => {
    const joined = new Float32Array(history.length + input.length);
    joined.set(history);
    joined.set(input, history.length);
    history = joined;
    const output: number[] = [];
    for (; position + halfWidth <= history.length - 1; position += step)
      output.push(sampleAt(position));
    const consumed = Math.max(0, Math.floor(position - halfWidth));
    history = history.subarray(consumed);
    position -= consumed;
    return Float32Array.from(output);
  };
}
