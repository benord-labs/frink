// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TalkState } from '../../../../shared/types/talk';
import { VOICE_CHUNK } from '../../../../shared/types/voice';
import { FakeAudioContext } from '../../test-utils/fake-audio-context';
import { installFakeMain } from '../../test-utils/fake-main';
import { installFakeMicrophone } from '../../test-utils/fake-microphone';
import { createTalkAudio } from './audio';

const main = installFakeMain();
const state = (change: Partial<TalkState>): TalkState => ({
  phase: 'listening',
  caption: null,
  doing: null,
  ask: null,
  lines: [],
  notice: null,
  problem: null,
  microphone: null,
  speech: null,
  ...change,
});
const say = (id: string, index: number, seconds = 1) =>
  main.send(VOICE_CHUNK, {
    id,
    index,
    sampleRate: 1_000,
    speed: 1,
    pcm: new Int16Array(seconds * 1_000).fill(1_000).buffer,
  });
const soon = () => new Promise((resolve) => setImmediate(resolve));

const onMicrophone = vi.fn();
const onPlayed = vi.fn();
let audio: ReturnType<typeof createTalkAudio>;

beforeEach(() => {
  vi.clearAllMocks();
  audio = createTalkAudio({ onMicrophone, onPlayed });
});
afterEach(() => audio.stop());

describe('the microphone', () => {
  let microphone: ReturnType<typeof installFakeMicrophone>;
  beforeEach(() => {
    main.audio.length = 0;
    microphone = installFakeMicrophone();
  });

  it('is heard by its session alone, and let go with it', async () => {
    audio.follow(state({ microphone: 'a' }));
    audio.follow(state({ microphone: 'a', phase: 'thinking' }));
    await soon();
    expect(microphone.getUserMedia).toHaveBeenCalledOnce();
    expect(onMicrophone).toHaveBeenCalledExactlyOnceWith(true);
    microphone.hear();
    expect(main.audio.map(({ id }) => id)).toEqual(['a']);
    expect(audio.levelOf('you')).toBeGreaterThan(0.5);
    audio.follow(state({ phase: 'ended' }));
    expect(microphone.stop).toHaveBeenCalledOnce();
    expect(audio.levelOf('you')).toBe(0);
  });

  it('is let go at once when it opens after the conversation ended', async () => {
    audio.follow(state({ microphone: 'a' }));
    audio.follow(state({ phase: 'ended' }));
    await soon();
    expect(microphone.stop).toHaveBeenCalledOnce();
    expect(onMicrophone).not.toHaveBeenCalled();
  });

  it('says when it cannot open, or goes away', async () => {
    microphone.getUserMedia.mockRejectedValueOnce(new Error('none'));
    audio.follow(state({ microphone: 'a' }));
    await soon();
    expect(onMicrophone).toHaveBeenLastCalledWith(false);
    audio.follow(state({ microphone: 'b' }));
    await soon();
    microphone.unplug();
    expect(onMicrophone.mock.calls).toEqual([[false], [true], [false]]);
  });
});

describe('Frink’s voice', () => {
  beforeEach(() => vi.stubGlobal('AudioContext', FakeAudioContext));

  it('plays only the request that is current, and reports each sentence', () => {
    audio.follow(state({ phase: 'speaking', speech: 'one' }));
    say('one', 0);
    say('other', 0);
    say('one', 1);
    const context = FakeAudioContext.current;
    expect(context.heard).toHaveLength(2);
    context.advance(1);
    context.advance(1);
    expect(onPlayed.mock.calls).toEqual([
      ['one', 0],
      ['one', 1],
    ]);
  });

  it('reports a sentence without sound only once those before it were played', () => {
    audio.follow(state({ phase: 'speaking', speech: 'one' }));
    say('one', 0);
    say('one', 1, 0);
    expect(onPlayed).not.toHaveBeenCalled();
    FakeAudioContext.current.advance(1);
    expect(onPlayed.mock.calls).toEqual([['one', 0]]);
    FakeAudioContext.current.advance(1);
    expect(onPlayed).toHaveBeenLastCalledWith('one', 1);
  });

  it('leaves out most of the silence around a sentence', () => {
    audio.follow(state({ phase: 'speaking', speech: 'one' }));
    const samples = new Int16Array(3_000).fill(1_000, 1_000, 2_000);
    main.send(VOICE_CHUNK, {
      id: 'one',
      index: 0,
      sampleRate: 1_000,
      speed: 1,
      pcm: samples.buffer,
    });
    expect(FakeAudioContext.current.heard[0].seconds).toBeCloseTo(1.29, 2);
  });

  it('holds its sentence while someone speaks, and goes silent when the request is dropped', () => {
    audio.follow(state({ phase: 'speaking', speech: 'one' }));
    say('one', 0, 4);
    const context = FakeAudioContext.current;
    audio.follow(state({ phase: 'paused', speech: 'one' }));
    expect(context.state).toBe('suspended');
    audio.follow(state({ phase: 'speaking', speech: 'one' }));
    expect(context.state).toBe('running');
    audio.follow(state({ phase: 'listening', speech: null }));
    expect(context.state).toBe('closed');
    say('one', 1);
    expect(context.heard).toHaveLength(1);
  });
});
