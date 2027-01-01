import { getPreference, setPreference } from '../../../db/repos/composer-settings';
import { botHost } from '../../host';
import { cancelJob } from '../../runner';
import { changeRoutine, jobsIn, OPEN_STATES, readRoutines, type StoredRoutine } from '../../store';
import { saveMayLookDaily } from '../limits';
import { DAILY_LOOK } from '../rules';

/** Stops the daily look that runs now, also one at a time the owner picked. */
export function stopDailyLook(): void {
  for (const { id, sourceId } of jobsIn(botHost.getDatabase(), OPEN_STATES)) {
    if (sourceId === DAILY_LOOK) cancelJob(id);
  }
}

const KEY = 'bot.dailyLookWas';
type Was = Pick<StoredRoutine, 'skips' | 'lastRunAt' | 'skippedAt' | 'note'>;

/** Before the look goes: keeps the days it is to leave out and when it ran, for when it comes back. */
export function putAway(): void {
  const db = botHost.getDatabase();
  const look = readRoutines(db).find(({ id }) => id === DAILY_LOOK);
  if (!look) return;
  const { skips, lastRunAt, skippedAt, note } = look;
  setPreference(db, KEY, { skips, lastRunAt, skippedAt, note } satisfies Was);
}

/** The look is back, as it was. */
export function bringBack(): void {
  const db = botHost.getDatabase();
  const was = getPreference<Was>(db, KEY);
  if (was) changeRoutine(db, DAILY_LOOK, was);
}

/** The owner wants it no longer: none comes back, and the one that runs reads no further. */
export function dropDailyLook(): void {
  putAway();
  saveMayLookDaily(false);
  stopDailyLook();
}
