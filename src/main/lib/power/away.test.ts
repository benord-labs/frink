import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createAwayWatch } from './away';

const MINUTE = 60_000;
const START = 1_000 * MINUTE;

let lastInput: number;
let state: 'active' | 'idle' | 'locked' | 'unknown';
const onReturn = vi.fn();

const watch = () =>
  createAwayWatch(
    { idleSeconds: () => (Date.now() - lastInput) / 1_000, state: () => state },
    onReturn,
  );

beforeEach(() => {
  vi.useFakeTimers({ now: START });
  lastInput = START;
  state = 'active';
  onReturn.mockReset();
});

afterEach(() => vi.useRealTimers());

/** Lets time pass with nobody there, then the person touches the computer. */
function comeBackAfter(minutes: number) {
  vi.setSystemTime(Date.now() + minutes * MINUTE);
  lastInput = Date.now();
}

it('notices a return after half an hour once, and says when the person left', () => {
  const { check } = watch();
  comeBackAfter(29);
  check();
  expect(onReturn).not.toHaveBeenCalled();

  const left = Date.now();
  vi.setSystemTime(left + 20 * MINUTE);
  check();
  comeBackAfter(20);
  check();
  check();
  expect(onReturn.mock.calls).toEqual([[left]]);
});

it('waits for the screen to be unlocked, though typing the password is input', () => {
  const { check } = watch();
  comeBackAfter(60);
  state = 'locked';
  check();
  expect(onReturn).not.toHaveBeenCalled();
  state = 'active';
  check();
  expect(onReturn).toHaveBeenCalledWith(START);
});

it('goes by input inside Frink where the system cannot say how long it was idle', () => {
  const { check } = watch();
  state = 'unknown';
  comeBackAfter(60);
  check();
  expect(onReturn).not.toHaveBeenCalled();
  check(Date.now());
  expect(onReturn).toHaveBeenCalledWith(START);
});
