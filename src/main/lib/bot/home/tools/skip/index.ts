import { botHost } from '../../../host';
import { dropLeftOut } from '../../../let-go';
import { comingUp, openDue } from '../../../routines';
import { botChanged, startJobs } from '../../../runner';
import {
  changeRoutine,
  jobsIn,
  moveJob,
  readRoutines,
  type Skip,
  type StoredRoutine,
} from '../../../store';
import { dayOf, startOfDay } from '../../../repeat/day';
import {
  isLeftOut,
  leaveOut,
  localTime,
  maxLate,
  newestTime,
  saysLeftOut,
  skipAt,
} from '../../../when';
import { ToolRefusal } from '../refusal';
import type { Input } from '../schemas';
import { noTask } from '../tasks';

/** The newest time, if it is on one of these days. After a flight east on the day it was saved, that
 * time is from before it was saved, and what was let go with it stands in. */
function newestOn(routine: StoredRoutine, days: Skip): number | null {
  const at = newestTime(routine, botHost.now()) ?? routine.letGo?.at ?? null;
  return at !== null && isLeftOut(at, days) ? at : null;
}

/** Whether a time of its has passed that is still made up for. */
function isToCome(routine: StoredRoutine): boolean {
  const due = openDue(routine);
  return due !== null && botHost.now() - due <= maxLate(routine.when);
}

/** What was let go with this time, unless a newer one has come since. */
const goneWith = ({ letGo }: StoredRoutine, due: number): StoredRoutine['letGo'] =>
  letGo && due <= letGo.at && letGo.at <= botHost.now() ? letGo : undefined;

/** Its newest time goes with what stood in for it: an older run that still waits, or an older time. */
function leaveNewest(routine: StoredRoutine, days: Skip): void {
  const due = newestOn(routine, days);
  if (due === null) return;
  const at = botHost.now();
  // One that came while it was left out already had nothing to let go.
  const skippedAt = skipAt(due, routine.skips) ? at : routine.skippedAt;
  const gone = goneWith(routine, due) ?? { at, skippedAt, runs: [] };
  changeRoutine(botHost.getDatabase(), routine.id, { skippedAt: at, letGo: gone });
  dropLeftOut(routine.id, gone.at);
}

/** Has the newest time back as it was when it was left out. One that came while it was left out stays
 * undone. */
function bringBack(routine: StoredRoutine, days: Skip): void {
  const db = botHost.getDatabase();
  const now = botHost.now();
  const due = newestOn(routine, days);
  if (due === null || !skipAt(due, routine.skips)) return;
  const gone = goneWith(routine, due);
  if (!gone || now - gone.at > maxLate(routine.when)) {
    // An older one that is still to be made up for starts once, for both.
    if (!isToCome(routine)) changeRoutine(db, routine.id, { skippedAt: now });
    return;
  }
  changeRoutine(db, routine.id, { skippedAt: gone.skippedAt, letGo: undefined });
  for (const run of gone.runs) moveJob(db, run, ['cancelled'], { state: 'queued', endedAt: null });
  startJobs();
}

/** Whether it has a run that is not over, or a time that one is yet to start for. */
function waits(id: string): boolean {
  const db = botHost.getDatabase();
  return (
    readRoutines(db).some((each) => each.id === id && isToCome(each)) ||
    jobsIn(db, ['queued', 'running']).some(({ sourceId }) => sourceId === id)
  );
}

/** Only ever leaves some out, so it needs no yes. */
export function skip({ id, first, last, back }: Input<'skip'>): string {
  const db = botHost.getDatabase();
  const task = readRoutines(db).find((each) => each.id === id);
  if (!task) throw noTask(id);
  if (task.when.kind === 'once' || task.when.kind === 'event') {
    throw new ToolRefusal('That one does not repeat. Drop it with unschedule.');
  }
  const now = botHost.now();
  const [from, until] = [startOfDay(first), startOfDay(last, 1)];
  if (until <= from) throw new ToolRefusal('last is before first.');
  if (until <= now) throw new ToolRefusal(`Those days are over. It is ${localTime(now)} now.`);
  const days: Skip = { from: first, until: dayOf(until) };
  const skips = leaveOut(task.skips, days, back, now);
  const wasWaiting = waits(id);
  if (back) bringBack(task, days);
  else leaveNewest(task, days);
  changeRoutine(db, id, { skips });
  botChanged();
  const nextAt = comingUp().find((each) => each.id === id)?.nextAt ?? null;
  const next = nextAt === null ? '' : ` Next: ${localTime(nextAt)}.`;
  const isOn = back && !wasWaiting && waits(id);
  const again = isOn ? ' The run that was left out waits for its turn again.' : '';
  return `Left out now: ${saysLeftOut(skips, now).join('; ') || 'nothing'}.${again}${next}`;
}
