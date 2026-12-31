import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createAwakeClock } from './awake';

const SECOND = 1_000;
const MINUTE = 60 * SECOND;

let lastInput: number;
let clock: ReturnType<typeof createAwakeClock>;

beforeEach(() => {
  vi.useFakeTimers({ now: 1_000 * MINUTE });
  lastInput = Date.now();
  clock = createAwakeClock({
    now: () => Date.now(),
    idleSeconds: () => (Date.now() - lastInput) / SECOND,
  });
  clock.awakeMs();
});

afterEach(() => vi.useRealTimers());

/** No timer runs while the computer sleeps; the clock on the wall goes on. */
const sleepFor = (ms: number) => vi.setSystemTime(Date.now() + ms);

it('is there to stay when Frink opens, also with nobody at the computer', () => {
  lastInput = 0;
  expect(clock.isAwakeToStay()).toBe(true);
  vi.advanceTimersByTime(10 * MINUTE);
  expect(clock.isAwakeToStay()).toBe(true);
});

it('is not there to stay in the seconds a Mac wakes by itself, however often', () => {
  for (const seconds of [2, 22, 45]) {
    sleepFor(15 * MINUTE);
    expect(clock.isAwakeToStay()).toBe(false);
    vi.advanceTimersByTime(seconds * SECOND);
    expect(clock.isAwakeToStay()).toBe(false);
  }
});

it('is there to stay after a minute awake, or as soon as somebody uses it', () => {
  sleepFor(15 * MINUTE);
  expect(clock.isAwakeToStay()).toBe(false);
  vi.advanceTimersByTime(MINUTE);
  expect(clock.isAwakeToStay()).toBe(true);

  sleepFor(15 * MINUTE);
  expect(clock.isAwakeToStay()).toBe(false);
  vi.advanceTimersByTime(3 * SECOND);
  lastInput = Date.now();
  vi.advanceTimersByTime(SECOND);
  expect(clock.isAwakeToStay()).toBe(true);
});

it('stands still while the computer sleeps', () => {
  const before = clock.awakeMs();
  vi.advanceTimersByTime(2 * SECOND);
  sleepFor(15 * MINUTE);
  vi.advanceTimersByTime(2 * SECOND);
  sleepFor(16 * MINUTE);
  expect(clock.awakeMs() - before).toBeLessThan(10 * SECOND);
});

it('does not take a timer that macOS held back for sleep', () => {
  lastInput = 0;
  for (let i = 0; i < 5; i++) {
    sleepFor(30 * SECOND);
    expect(clock.isAwakeToStay()).toBe(true);
  }
});
