import { describe, expect, it } from 'vitest';
import type { Heard } from '../../../../shared/types/voice/listening';
import { LISTENING_BLOCK, LISTENING_RATE } from '../../../../shared/types/voice/listening';
import { type Activity, createHearing, type Ears } from './hearing';

const at = (time: number) => Math.round(time * LISTENING_RATE);
/** How late the model says that speech started or stopped. */
const LATE = 0.3;

type Script = {
  /** When someone speaks, in seconds. */
  speech: [from: number, to: number][];
  /** What is said during each second. */
  words?: string[];
  /** How long the model needs per second of audio, in seconds. */
  pace?: number;
  finished?: Ears['isFinished'];
  late?: number;
  /** When the words so far are asked for, in seconds. */
  hurries?: number[];
  quick?: boolean;
};

/** Plays `length` seconds to a hearing whose samples hold their own time, so a pass can be read. */
function play(length: number, script: Script) {
  const { speech, words = [], pace = 0, finished = () => true, late = LATE } = script;
  let { hurries = [] } = script;
  const heard: { time: number; event: Heard }[] = [];
  const passes: { from: number; to: number }[] = [];
  let clock = 0;
  let sent = 0;
  const pending = speech.flatMap(([from, to]): Activity[] => [
    { kind: 'start', at: at(from) },
    { kind: 'end', at: at(to) },
  ]);
  const ears: Ears = {
    activity(block) {
      const now = sent + block.length;
      const due = pending.filter((each) => each.at + at(late) <= now);
      return pending.splice(0, due.length);
    },
    transcribe(samples) {
      const pass = { from: samples[0], to: samples[samples.length - 1] };
      passes.push(pass);
      clock += (samples.length / LISTENING_RATE) * pace * 1000;
      const said = words.filter((_, second) => second >= pass.from - 0.5 && second < pass.to);
      return said.join(' ');
    },
    isFinished: finished,
    now: () => clock,
  };
  const hearing = createHearing(
    ears,
    (event) => heard.push({ time: sent / LISTENING_RATE, event }),
    script.quick ?? false,
  );
  for (; sent < at(length); sent += LISTENING_BLOCK) {
    const from = sent;
    for (; hurries[0] <= sent / LISTENING_RATE; hurries = hurries.slice(1)) hearing.hurry();
    hearing.hear(Float32Array.from({ length: LISTENING_BLOCK }, (_, n) => (from + n) / 16_000));
  }
  const events = () => heard.map(({ event }) => event);
  const timeOf = (kind: Heard['kind']) => heard.find(({ event }) => event.kind === kind)?.time;
  return { hearing, passes, events, timeOf, kinds: () => events().map(({ kind }) => kind) };
}

describe('hearing', () => {
  it('keeps the first word, though speech is noticed late', () => {
    const { passes, events } = play(4, { speech: [[1, 2]], words: ['', 'hello'] });
    expect(passes[0].from).toBeCloseTo(0.8, 1);
    expect(events()).toEqual([
      { kind: 'speech' },
      { kind: 'live', text: 'hello' },
      { kind: 'final', text: 'hello', more: false },
    ]);
  });

  it('gives the words so far when hurried, but not the same words twice', () => {
    const script: Script = { speech: [[1, 1.8]], words: ['', 'stop'], hurries: [1.45, 1.45] };
    const { passes, timeOf } = play(2, script);
    expect(timeOf('live')).toBeLessThan(1.5);
    expect(passes).toHaveLength(1);
  });

  it('settles a finished thought after a short pause', () => {
    const { timeOf } = play(5, { speech: [[1, 2]], words: ['', 'hello'] });
    expect(timeOf('final')).toBeGreaterThanOrEqual(2.4);
    expect(timeOf('final')).toBeLessThan(2.8);
  });

  it('settles sooner for someone waiting, once the words end a sentence', () => {
    const script: Script = { speech: [[1, 2]], words: ['', 'Hello.'], quick: true };
    const { timeOf, passes } = play(5, script);
    expect(timeOf('final')).toBeLessThan(2.4);
    // Once while they spoke and once after: the words that settle are not heard again.
    expect(passes).toHaveLength(2);
    // The model often leaves the full stop out, which only takes a longer pause to be sure of.
    const without = play(5, { ...script, words: ['', 'hello'] }).timeOf('final');
    expect(without).toBeGreaterThan(3.3);
    expect(without).toBeLessThan(3.7);
    // A thought that merely stops for breath, though it sounds finished.
    const { events } = play(8, {
      ...script,
      speech: [
        [1, 2],
        [3, 4],
      ],
      words: ['', 'Tell the docs chat', '', 'yes.'],
    });
    expect(events().filter(({ kind }) => kind === 'final')).toEqual([
      { kind: 'final', text: 'Tell the docs chat  yes.', more: false },
    ]);
  });

  it('shows an unfinished thought at once but waits for the rest of it', () => {
    const { events, timeOf } = play(8, {
      speech: [
        [1, 2],
        [3, 4],
      ],
      words: ['', 'and', '', 'then'],
      finished: () => false,
    });
    expect(events().filter(({ kind }) => kind === 'speech')).toHaveLength(1);
    expect(events().filter(({ kind }) => kind === 'final')).toEqual([
      { kind: 'final', text: 'and  then', more: false },
    ]);
    expect(timeOf('final')).toBeGreaterThanOrEqual(5.8);
  });

  it('takes a stop and a start in the same breath as one thought', () => {
    const { kinds } = play(6, {
      speech: [
        [1, 2],
        [2.01, 3],
      ],
      words: ['', 'one', 'two'],
    });
    expect(kinds().filter((kind) => kind === 'final')).toHaveLength(1);
    expect(kinds().filter((kind) => kind === 'speech')).toHaveLength(1);
  });

  it('keeps a word that starts while the pause before it is being settled', () => {
    const { passes, events } = play(6, {
      speech: [
        [1, 2],
        [2.55, 3.5],
      ],
      words: ['', 'one', '', 'two'],
    });
    expect(events().filter(({ kind }) => kind === 'final')).toHaveLength(2);
    expect(passes.at(-1)?.from).toBeCloseTo(2.35, 1);
  });

  it('makes fewer live passes when each one is slow', () => {
    const long: Script = {
      speech: [[1, 13]],
      words: Array.from({ length: 13 }, (_, n) => `w${n}`),
    };
    const quick = play(12, long).passes.length;
    const slow = play(12, { ...long, pace: 1 }).passes.length;
    expect(quick).toBeGreaterThan(10);
    expect(slow).toBeLessThan(5);
  });

  it('cuts endless speech, and says the thought goes on', () => {
    const words = Array.from({ length: 41 }, (_, n) => (n > 0 && n < 40 ? `w${n}` : ''));
    const { passes, events } = play(44, { speech: [[1, 40]], words });
    const finals = events().filter((event) => event.kind === 'final');
    expect(finals.map(({ more }) => more)).toEqual([true, false]);
    expect(Math.max(...passes.map(({ from, to }) => to - from))).toBeLessThanOrEqual(28.2);
  });

  it('does not repeat its words when the speech had already stopped before the cut', () => {
    const words = Array.from({ length: 28 }, (_, n) => `w${n}`);
    const { events } = play(36, { speech: [[1, 28]], words, late: 3.5 });
    expect(events().filter(({ kind }) => kind === 'final')).toHaveLength(1);
    expect(events().at(-1)).toEqual({ kind: 'quiet' });
  });

  it('settles a long stretch at a pause, then says when the thought is over', () => {
    const { events, timeOf } = play(24, {
      speech: [[1, 19]],
      words: Array.from({ length: 19 }, () => 'word'),
      finished: () => false,
    });
    expect(events().at(-2)).toMatchObject({ kind: 'final', more: true });
    expect(events().at(-1)).toEqual({ kind: 'quiet' });
    expect(timeOf('final')).toBeLessThan(20);
    expect(timeOf('quiet')).toBeGreaterThanOrEqual(20.8);
  });

  it('answers a noise with quiet and no words', () => {
    expect(play(5, { speech: [[1, 2]] }).events()).toEqual([{ kind: 'speech' }, { kind: 'quiet' }]);
  });

  it('settles half a word when told to finish, then closes once', () => {
    const { hearing, events } = play(2, { speech: [[1, 9]], words: ['', 'hel'] });
    hearing.finish();
    expect(events().slice(-2)).toEqual([
      { kind: 'final', text: 'hel', more: false },
      { kind: 'closed' },
    ]);
  });

  it('settles the words when the model cannot tell whether they are finished', () => {
    const { timeOf } = play(5, {
      speech: [[1, 2]],
      words: ['', 'hello'],
      finished: () => {
        throw new Error('no answer');
      },
    });
    expect(timeOf('final')).toBeLessThan(2.8);
  });
});
