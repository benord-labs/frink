// @vitest-environment happy-dom
import { act, render } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { TalkAudio } from '@/lib/brief/talk/audio';
import { VoiceLine } from '.';

/** The height of each bar, for every picture drawn. */
let pictures: number[][];
let level: number;
let hear: () => void;
const audio = {
  current: {
    follow: () => undefined,
    levelOf: () => level,
    setOnSound: (listener) => (hear = listener),
    stop: () => undefined,
  } satisfies TalkAudio,
};
const seconds = (count: number) => act(() => vi.advanceTimersByTime(count * 1_000));
const prefersLessMotion = (matches: boolean) =>
  vi.stubGlobal('matchMedia', () => ({
    matches,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));

beforeEach(() => {
  vi.useFakeTimers();
  pictures = [];
  level = 0;
  prefersLessMotion(false);
  vi.spyOn(HTMLCanvasElement.prototype, 'clientWidth', 'get').mockReturnValue(300);
  const context = {
    setTransform: () => undefined,
    clearRect: () => pictures.push([]),
    beginPath: () => undefined,
    roundRect: (_x: number, _y: number, _width: number, height: number) =>
      pictures.at(-1)?.push(height),
    fill: () => undefined,
  };
  // SAFETY: the line uses only these parts of a drawing context.
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never);
});

it('draws nothing while it is quiet, and wakes at the first sound', () => {
  render(<VoiceLine mode="you" audio={audio} />);
  seconds(1);
  const resting = pictures.length;
  seconds(5);
  expect(pictures).toHaveLength(resting);
  level = 0.8;
  hear();
  seconds(0.5);
  expect(pictures.length).toBeGreaterThan(resting + 5);
  expect(Math.max(...(pictures.at(-1) ?? []))).toBeGreaterThan(10);
});

it('stays under 31 pictures a second', () => {
  render(<VoiceLine mode="thinking" audio={audio} />);
  seconds(1);
  const first = pictures.length;
  seconds(1);
  expect(pictures.length - first).toBeGreaterThan(20);
  expect(pictures.length - first).toBeLessThanOrEqual(31);
});

it('changes at most four times a second for people who asked for less motion', () => {
  prefersLessMotion(true);
  level = 0.8;
  render(<VoiceLine mode="frink" audio={audio} />);
  seconds(2);
  expect(pictures.length).toBeGreaterThan(3);
  expect(pictures.length).toBeLessThanOrEqual(8);
});
