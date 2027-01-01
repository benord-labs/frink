import { clip } from '../../../brief/asks';
import { botHost } from '../../host';
import { lastRuns, type StoredRoutine } from '../../store';
import { dueTime, nextTime } from '../../when';
import { DAILY_LOOK, isNight } from '../rules';
import { readsIn } from './notice';
import { openEnds } from './open-ends';

/** Input this lately means somebody is there. */
const HERE_SECONDS = 120;
const NOTE_MAX = 600;

/** Whether the owner is at the computer, so today's look need not wait for its time. */
const isOwnerHere = (): boolean => !isNight(botHost.now()) && botHost.idleSeconds() < HERE_SECONDS;

const HOUR_MS = 3_600_000;
/** One that failed, such as without a network, is tried once more. */
const TRIES = 2;

/** When today's look comes again: an hour after it failed. One the owner stopped does not. */
function againAt(today: number): number | null {
  const runs = lastRuns(botHost.getDatabase(), DAILY_LOOK, today, TRIES);
  if (runs.length === 0 || runs.length === TRIES || runs[0].state !== 'failed') return null;
  const at = (runs[0].endedAt ?? 0) + HOUR_MS;
  return at <= botHost.now() ? at : null;
}

/** When the look is due. At a time the owner picked it is a task like any other. Else it comes once the
 * owner is there, once a day, also where a flight west brings its time a second time. */
export function dailyDue(routine: StoredRoutine): number | null {
  const now = botHost.now();
  if (readsIn().length === 0) return null;
  if (!routine.own) return dueTime(routine, now);
  const today = new Date(now).setHours(0, 0, 0, 0);
  if ((routine.lastRunAt ?? 0) >= today) return againAt(today);
  const next = isOwnerHere() ? nextTime(routine, now) : null;
  if (next !== null && next < new Date(now).setHours(24, 0, 0, 0)) return next;
  const due = dueTime(routine, now);
  return due !== null && due > (routine.lastRunAt ?? 0) ? due : null;
}

/** What the look has to go on, besides the services. */
export const dailyData = ({ note }: StoredRoutine): string =>
  JSON.stringify({ yourLastNote: note && clip(note, NOTE_MAX), ...openEnds() });
