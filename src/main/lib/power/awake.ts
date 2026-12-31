import type { PowerState } from './away';

const TICK_MS = 5_000;
/** A tick this late means the computer slept: nothing in Frink runs meanwhile. A Mac sleeps for
 * minutes at a time, while macOS may hold back the timers of an app with no window for seconds. */
const SLEPT_MS = 60_000;
/** A Mac wakes by itself for up to 45 seconds at a time to fetch mail and the like, then sleeps on. */
const SETTLED_MS = 60_000;

type Clock = Pick<PowerState, 'idleSeconds'> & { now: () => number };

/** Knows how long the computer has really been awake, by the clock alone, from its first use on. */
export function createAwakeClock({ now, idleSeconds }: Clock) {
  let seenAt: number | null = null;
  let sleptMs = 0;
  // Whoever opened Frink is there.
  let wokeAt = -Infinity;

  function look(): number {
    const at = now();
    if (seenAt === null) setInterval(look, TICK_MS).unref();
    const gap = at - (seenAt ?? at);
    seenAt = at;
    if (gap >= SLEPT_MS) {
      sleptMs += gap;
      wokeAt = at;
    }
    return at;
  }

  return {
    /** A clock that stands still while the computer sleeps. */
    awakeMs: (): number => look() - sleptMs,
    /** Whether it is up to stay, so work that takes minutes can start: somebody used it since it
     * woke, or it has been awake for longer than it is by itself. */
    isAwakeToStay(): boolean {
      const awakeFor = look() - wokeAt;
      return awakeFor >= SETTLED_MS || idleSeconds() * 1_000 < awakeFor;
    },
  };
}
