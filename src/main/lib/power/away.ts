import type { PowerMonitor } from 'electron';

const AWAY_MS = 30 * 60_000;
const CHECK_MS = 10_000;

export type PowerState = {
  /** Seconds since the last input anywhere on the computer. */
  idleSeconds: () => number;
  state: () => ReturnType<PowerMonitor['getSystemIdleState']>;
};

/** Notices the first input after half an hour without any, by the clock, so sleep needs no care.
 * `onReturn` gets the time of the last input before it. */
export function createAwayWatch(
  { idleSeconds, state }: PowerState,
  onReturn: (awayFrom: number) => void,
) {
  let lastInput = Date.now();

  /** `inputAt`: input seen inside Frink, for a system that cannot say how long it has been idle. */
  function check(inputAt?: number): void {
    const current = state();
    // Typing the password is input too, but nobody is back until the screen is unlocked.
    if (current === 'locked' || (current === 'unknown' && inputAt === undefined)) return;
    const at = inputAt ?? Date.now() - idleSeconds() * 1_000;
    const awayFrom = lastInput;
    lastInput = Math.max(lastInput, at);
    if (at - awayFrom >= AWAY_MS) onReturn(awayFrom);
  }

  return {
    check,
    start: () => void setInterval(check, CHECK_MS).unref(),
  };
}
