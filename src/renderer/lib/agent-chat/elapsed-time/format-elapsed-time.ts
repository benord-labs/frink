/** "45s", "3m", "3m 12s"; empty under a second, so a just-started timer shows nothing yet. */
export function formatElapsedTime(ms: number): string {
  if (ms < 1000) return '';
  const seconds = Math.floor(ms / 1000);
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = seconds % 60;
  if (remainingSeconds === 0) return `${minutes}m`;
  return `${minutes}m ${remainingSeconds}s`;
}

/** A live turn's line: "Working for 1m 4s", or "Working…" until its first second has passed. */
export function formatWorkingLabel(ms: number): string {
  const elapsed = formatElapsedTime(ms);
  return elapsed ? `Working for ${elapsed}` : 'Working…';
}

/** A finished turn's collapsed header: "Worked for 1m 20s", or "Worked" when it was not timed. A
 * turn whose chat still waits on background work is only paused, so it says it carries on. */
export function formatWorkedLabel(durationMs: number | undefined, continuing = false): string {
  const elapsed = formatElapsedTime(durationMs ?? 0);
  const worked = elapsed ? `Worked for ${elapsed}` : 'Worked';
  return continuing ? `${worked} so far · continuing in the background` : worked;
}
