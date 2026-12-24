import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeAudioContext } from '../test-utils/fake-audio-context';
import { createPcmPlayer } from './pcm-player';

const RATE = 1_000;
/** A clip of `seconds`, recognisable by its level. */
const clip = (seconds: number, level: number, speed = 1, index = 0) => ({
  index,
  sampleRate: RATE,
  speed,
  pcm: new Int16Array(seconds * RATE).fill(level * 32_768).buffer,
});

const events = { onStart: vi.fn(), onSentence: vi.fn(), onFinish: vi.fn() };

beforeEach(() => {
  vi.stubGlobal('AudioContext', FakeAudioContext);
  vi.clearAllMocks();
});

describe('createPcmPlayer', () => {
  it('plays clips in order, each starting as the last ends, then finishes', () => {
    const player = createPcmPlayer(1, events);
    const context = FakeAudioContext.current;
    for (const level of [0.125, 0.25, 0.5]) player.add(clip(2, level));
    player.end();
    context.advance(5);
    expect(context.heard).toEqual([
      { at: 0, seconds: 2, first: 0.125 },
      { at: 2, seconds: 2, first: 0.25 },
      { at: 4, seconds: 2, first: 0.5 },
    ]);
    expect(events.onFinish).not.toHaveBeenCalled();
    context.advance(1);
    expect(events.onFinish).toHaveBeenCalledOnce();
    expect(context.state).toBe('closed');
  });

  it('reports each clip as it ends, and how loud it is meanwhile', () => {
    const onPlayed = vi.fn();
    const player = createPcmPlayer(1, { ...events, onPlayed });
    const context = FakeAudioContext.current;
    for (const level of [0.125, 0.25]) player.add(clip(2, level));
    context.advance(1);
    expect(onPlayed).not.toHaveBeenCalled();
    context.advance(1);
    expect(onPlayed).toHaveBeenCalledOnce();
    expect(player.level()).toBe(0);
    context.loudness = 0.1;
    expect(player.level()).toBeCloseTo(0.5);
    context.loudness = 0.9;
    expect(player.level()).toBe(1);
  });

  it('waits for a late clip instead of finishing', () => {
    const player = createPcmPlayer(1, events);
    const context = FakeAudioContext.current;
    player.add(clip(1, 0.5));
    context.advance(3);
    expect(events.onFinish).not.toHaveBeenCalled();
    player.add(clip(1, 0.25));
    expect(context.heard.at(-1)?.at).toBe(3);
  });

  it('holds its place while paused', () => {
    const player = createPcmPlayer(1, events);
    const context = FakeAudioContext.current;
    player.add(clip(2, 0.5));
    player.end();
    player.pause();
    context.advance(10);
    expect(events.onFinish).not.toHaveBeenCalled();
    player.resume();
    context.advance(2);
    expect(events.onFinish).toHaveBeenCalledOnce();
  });

  it('plays what is left at a new speed, straight away', () => {
    const player = createPcmPlayer(1, events);
    const context = FakeAudioContext.current;
    player.add(clip(4, 0.5));
    player.add(clip(3, 0.25));
    context.advance(1);
    player.setSpeed(1.5);
    expect(context.heard.slice(2)).toEqual([
      { at: 1, seconds: 2, first: expect.any(Number) },
      { at: 3, seconds: 2, first: expect.any(Number) },
    ]);
  });

  it('only makes up the speed a voice could not reach itself', () => {
    const player = createPcmPlayer(1.5, events);
    player.add(clip(3, 0.5, 1.5));
    player.add(clip(3, 0.5, 1.2));
    const [already, slower] = FakeAudioContext.current.heard;
    expect(already.seconds).toBe(3);
    expect(slower.seconds).toBeCloseTo(2.4, 2);
  });

  it('falls silent at once when stopped', () => {
    const player = createPcmPlayer(1, events);
    const context = FakeAudioContext.current;
    player.add(clip(2, 0.5));
    player.stop();
    context.advance(5);
    expect(context.state).toBe('closed');
    expect(events.onFinish).not.toHaveBeenCalled();
  });

  it('names the sentence being heard, not the ones scheduled after it, at any speed', () => {
    const player = createPcmPlayer(1, events);
    const context = FakeAudioContext.current;
    // The voice had nothing to say for sentence 1.
    for (const index of [0, 2, 3]) player.add(clip(2, 0.5, 1, index));
    const heard = () => events.onSentence.mock.lastCall?.[0];

    expect(heard()).toBe(0);
    context.advance(1);
    player.setSpeed(2);
    expect(heard()).toBe(0);
    context.advance(0.6);
    expect(heard()).toBe(2);
    context.advance(1);
    expect(heard()).toBe(3);
  });
});
