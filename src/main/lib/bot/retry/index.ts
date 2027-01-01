import { botHost } from '../host';
import { lastRuns, type StoredRoutine } from '../store';

const HOUR_MS = 3_600_000;
const FAILURES_BEFORE_WAIT = 3;

/** After three failures in a row a routine waits an hour, then four; null while it need not wait. */
export function retryAt({ id, since }: StoredRoutine): number | null {
  const runs = lastRuns(botHost.getDatabase(), id, since, FAILURES_BEFORE_WAIT + 1);
  const worked = runs.findIndex(({ state }) => state === 'done');
  const failures = worked === -1 ? runs.length : worked;
  if (failures < FAILURES_BEFORE_WAIT) return null;
  const wait = failures > FAILURES_BEFORE_WAIT ? 4 * HOUR_MS : HOUR_MS;
  const at = (runs[0].endedAt ?? 0) + wait;
  return at > botHost.now() ? at : null;
}
