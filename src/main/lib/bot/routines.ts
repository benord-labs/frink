import { randomUUID } from 'node:crypto';
import { TRPCError } from '@trpc/server';
import type { BotRoutine, BotRoutineInput } from '../../../shared/types/bot';
import { findApp } from '../apps/installed';
import { botHost } from './host';
import { dayIsFull, takeJob } from './requests';
import { botChanged } from './runner';
import {
  findJobByKey,
  jobsIn,
  lastRuns,
  OPEN_STATES,
  readPaused,
  readRoutines,
  saveRoutines,
  type StoredRoutine,
} from './store';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
/** A time missed for longer than this is let go. */
const MAX_LATE_MS = 12 * HOUR_MS;
const FAILURES_BEFORE_WAIT = 3;

const conflict = (message: string) => new TRPCError({ code: 'CONFLICT', message });

/** The last time a daily routine should have started, in local time. */
function lastTimeOfDay(time: string, now: number): number {
  const [hours, minutes] = time.split(':').map(Number);
  const at = new Date(now);
  at.setHours(hours, minutes, 0, 0);
  if (at.getTime() > now) at.setDate(at.getDate() - 1);
  return at.getTime();
}

/** The newest time a routine should have started; null while none has come since it was saved. */
function dueTime({ when, since }: StoredRoutine, now: number): number | null {
  if (when.kind === 'daily') {
    const due = lastTimeOfDay(when.time, now);
    return due > since ? due : null;
  }
  const step = when.minutes * MINUTE_MS;
  const times = Math.floor((now - since) / step);
  return times > 0 ? since + times * step : null;
}

/** How the last runs went. After three failures in a row a routine waits an hour, then four. */
function recentRuns({ id, since }: StoredRoutine): Pick<BotRoutine, 'nothingNew' | 'retryAt'> {
  const runs = lastRuns(botHost.getDatabase(), id, since, FAILURES_BEFORE_WAIT + 1);
  const worked = runs.findIndex(({ state }) => state === 'done');
  const failures = worked === -1 ? runs.length : worked;
  const wait = failures > FAILURES_BEFORE_WAIT ? 4 * HOUR_MS : HOUR_MS;
  const retryAt = (runs[0]?.endedAt ?? 0) + wait;
  const waits = failures >= FAILURES_BEFORE_WAIT && retryAt > botHost.now();
  return { nothingNew: runs[0]?.nothingNew ?? false, retryAt: waits ? retryAt : null };
}

/** The routines as the owner sees them. */
export function listRoutines(): BotRoutine[] {
  return readRoutines(botHost.getDatabase()).map((stored) => {
    const { since: _since, ...routine } = stored;
    const { lastRunAt, skippedAt } = routine;
    const skipped = skippedAt !== null && skippedAt > (lastRunAt ?? 0) ? skippedAt : null;
    return { ...routine, skippedAt: skipped, ...recentRuns(stored) };
  });
}

function change(id: string, part: Partial<StoredRoutine>): void {
  const db = botHost.getDatabase();
  saveRoutines(
    db,
    readRoutines(db).map((each) => (each.id === id ? { ...each, ...part } : each)),
  );
}

function start(routine: StoredRoutine, key: string): void {
  change(routine.id, { lastRunAt: botHost.now() });
  takeJob({
    sourceKind: 'routine',
    sourceId: routine.id,
    sourceName: routine.name,
    key,
    title: routine.name,
    instructions: routine.instructions,
    data: null,
    // One of its apps may have been removed since.
    apps: routine.appIds.flatMap((appId) => (findApp(appId) ? [{ appId, tools: null }] : [])),
    sites: routine.sites,
    files: [],
    state: 'queued',
  });
}

const isBusy = (id: string): boolean =>
  jobsIn(botHost.getDatabase(), OPEN_STATES).some(({ sourceId }) => sourceId === id);

/** Starts every routine that is due. Of the times missed while Frink was closed or the computer
 * slept, only the newest counts; the due time is the job's key, so it never starts twice. */
export function checkRoutines(): void {
  const db = botHost.getDatabase();
  if (readPaused(db)) return;
  const now = botHost.now();
  for (const routine of readRoutines(db)) {
    const due = routine.enabled ? dueTime(routine, now) : null;
    if (due === null || now - due > MAX_LATE_MS || due <= (routine.skippedAt ?? 0)) continue;
    const key = `due:${due}`;
    if (findJobByKey(db, routine.id, key) || recentRuns(routine).retryAt !== null) continue;
    if (isBusy(routine.id)) {
      change(routine.id, { skippedAt: due });
      botChanged();
    } else if (!dayIsFull()) {
      start(routine, key);
    }
  }
}

/** Runs a routine now, whatever its time. */
export function runRoutine(id: string): void {
  const routine = readRoutines(botHost.getDatabase()).find((each) => each.id === id);
  if (!routine) throw conflict('That routine is gone.');
  if (isBusy(id)) throw conflict("Its last run isn't over yet.");
  start(routine, randomUUID());
}

/** Adds a routine, or changes the one it names. */
export function saveRoutine({ id, ...input }: BotRoutineInput): void {
  const db = botHost.getDatabase();
  const routines = readRoutines(db);
  const index = routines.findIndex((routine) => routine.id === id);
  const known = routines[index];
  const routine: StoredRoutine = {
    ...input,
    id: known?.id ?? randomUUID(),
    lastRunAt: known?.lastRunAt ?? null,
    skippedAt: known?.skippedAt ?? null,
    since: botHost.now(),
  };
  saveRoutines(db, known ? routines.with(index, routine) : [...routines, routine]);
  botChanged();
}

export function deleteRoutine(id: string): void {
  const db = botHost.getDatabase();
  saveRoutines(
    db,
    readRoutines(db).filter((routine) => routine.id !== id),
  );
  botChanged();
}
