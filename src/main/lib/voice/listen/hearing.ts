import { type Heard, LISTENING_RATE } from '../../../../shared/types/voice/listening';

/** Speech starting or stopping at a sample of the session. */
export type Activity = { kind: 'start' | 'end'; at: number };

export type Ears = {
  /** What changed in this block; it follows on from the block before. */
  activity: (block: Float32Array) => Activity[];
  transcribe: (samples: Float32Array) => string;
  /** Whether the speech in `samples` sounds like a finished thought. */
  isFinished: (samples: Float32Array) => boolean;
  /** Milliseconds, to see how long one pass takes on this computer. */
  now: () => number;
};

const seconds = (value: number): number => Math.round(value * LISTENING_RATE);

const LEAD_IN = seconds(0.2);
const KEPT_BEFORE_SPEECH = seconds(1);
const LIVE_EVERY = seconds(0.7);
const ASK_AFTER_QUIET = seconds(0.6);
const SETTLE_AFTER_QUIET = seconds(2);
/** A pause this long needs no full stop in the words, which the model often leaves out. */
const QUICK_ASK_AFTER_QUIET = seconds(1.4);
const ENDS_SENTENCE = /[.?!…]["'”’)]*$/;
/** A stretch this long settles at the next pause, so that a pass over it stays quick. */
const LONG_STRETCH = seconds(15);
const LONGEST_STRETCH = seconds(28);
const CUT_WITHIN = seconds(3);
/** Given less than this, the model makes a word up. */
const SHORTEST_PASS = seconds(0.4);

type Blocks = { at: number; samples: Float32Array }[];

function samplesBetween(blocks: Blocks, from: number, to: number): Float32Array {
  const joined = new Float32Array(Math.max(0, to - from));
  for (const { at, samples } of blocks) {
    const part = samples.subarray(Math.max(0, from - at), Math.max(0, to - at));
    if (part.length > 0) joined.set(part, Math.max(at, from) - from);
  }
  return joined;
}

/** The middle of the quietest block after `from`, where a cut is least likely to split a word. */
function quietestAfter(blocks: Blocks, from: number): number {
  let best = { at: from, loudness: Number.POSITIVE_INFINITY };
  for (const { at, samples } of blocks) {
    if (at < from) continue;
    const loudness = samples.reduce((sum, sample) => sum + sample * sample, 0);
    if (loudness < best.loudness) best = { at: at + (samples.length >> 1), loudness };
  }
  return best.at;
}

/** Turns a stream of audio into words. Time is counted in samples, so nothing here waits. `quick`:
 * someone waits for an answer, so a thought may settle from the start of the pause after it. */
export function createHearing(ears: Ears, emit: (heard: Heard) => void, quick: boolean) {
  let blocks: Blocks = [];
  /** How many samples have arrived. */
  let now = 0;
  /** Where the words that are not settled yet begin; null between stretches. */
  let from: number | null = null;
  /** Where the current pause began; null while someone speaks. */
  let quietFrom: number | null = null;
  /** `speech` was sent and is still to be answered. */
  let inThought = false;
  let askedAboutPause = false;
  let live = '';
  /** The last pass: what it covered and what it cost, in samples. */
  let pass = { to: 0, cost: 0, text: '' };

  /** Everything said since `start`, with any pause after it cut short. */
  function transcribe(start: number, to = now): string {
    const began = ears.now();
    const end = quietFrom === null ? to : Math.min(to, quietFrom + LEAD_IN);
    const text =
      end - start < SHORTEST_PASS ? '' : ears.transcribe(samplesBetween(blocks, start, end)).trim();
    pass = { to, cost: ((ears.now() - began) / 1000) * LISTENING_RATE, text };
    return text;
  }

  function hearLive(start: number): void {
    const text = transcribe(start);
    if (!text || text === live) return;
    live = text;
    emit({ kind: 'live', text });
  }

  function endThought(): void {
    inThought = false;
    emit({ kind: 'quiet' });
  }

  /** Settles the words from `start` to `to`; with `more` the same thought goes on. */
  function settle(start: number, more: boolean, to = now): void {
    // A pass made just now, or during this pause, already heard every word.
    const heardAll = quietFrom !== null && pass.to >= Math.min(to, quietFrom + LEAD_IN);
    const text = heardAll ? pass.text : transcribe(start, to);
    from = null;
    live = '';
    if (text) emit({ kind: 'final', text, more });
    if (more) return;
    if (text) inThought = false;
    else endThought();
  }

  function onActivity({ kind, at }: Activity): void {
    if (kind === 'end') {
      quietFrom = at;
      askedAboutPause = false;
      return;
    }
    // Not from before the last pause began: those words are settled already.
    if (from === null) {
      from = Math.max(at - LEAD_IN, quietFrom ?? 0, blocks[0].at);
      pass = { ...pass, to: from };
    }
    quietFrom = null;
    if (inThought) return;
    inThought = true;
    emit({ kind: 'speech' });
  }

  function whileSpeaking(start: number): void {
    if (now - start >= LONGEST_STRETCH) {
      const cut = quietestAfter(blocks, now - CUT_WITHIN);
      settle(start, true, cut);
      from = cut;
      pass = { ...pass, to: cut, text: '' };
    } else if (now - pass.to >= Math.max(LIVE_EVERY, 2 * pass.cost)) {
      hearLive(start);
    }
  }

  function soundsFinished(start: number): boolean {
    try {
      return ears.isFinished(samplesBetween(blocks, start, now));
    } catch {
      return true;
    }
  }

  /** The words and the sound of them have to agree, since a short pause alone says little. */
  function settleQuickly(start: number, pause: number): void {
    if (pass.to < pause + LEAD_IN) hearLive(start);
    const mayEnd = askedAboutPause || ENDS_SENTENCE.test(pass.text);
    if (mayEnd && soundsFinished(start)) settle(start, false);
  }

  function whileQuiet(start: number, pause: number): void {
    const quiet = now - pause;
    if (quiet >= SETTLE_AFTER_QUIET) return settle(start, false);
    if (askedAboutPause) return;
    askedAboutPause = quiet >= (quick ? QUICK_ASK_AFTER_QUIET : ASK_AFTER_QUIET);
    if (quick) settleQuickly(start, pause);
    else if (askedAboutPause && soundsFinished(start)) settle(start, false);
    if (from === null || !askedAboutPause) return;
    if (now - start >= LONG_STRETCH) settle(start, true);
    else hearLive(start);
  }

  return {
    hear(samples: Float32Array): void {
      blocks.push({ at: now, samples });
      now += samples.length;
      ears.activity(samples).forEach(onActivity);
      const quiet = quietFrom === null ? 0 : now - quietFrom;
      if (from !== null && quietFrom === null) whileSpeaking(from);
      else if (from !== null && quietFrom !== null) whileQuiet(from, quietFrom);
      else if (inThought && quiet >= SETTLE_AFTER_QUIET) endThought();
      const keepFrom = from ?? now - KEPT_BEFORE_SPEECH;
      blocks = blocks.filter((block) => block.at + block.samples.length > keepFrom);
    },
    /** Hears the words so far, unless a pass has just heard them. */
    hurry(): void {
      if (from !== null && quietFrom === null && now > pass.to) hearLive(from);
    },
    finish(): void {
      if (from !== null) settle(from, false);
      else if (inThought) endThought();
      emit({ kind: 'closed' });
    },
  };
}
