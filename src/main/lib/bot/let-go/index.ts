import { botHost } from '../host';
import { askedBy } from '../questions';
import { cancelJob, ifUntouched, onceOpen } from '../runner';
import { type BotJobRow, changeRoutine, jobsIn, readRoutines } from '../store';

/** The runs of a routine that wait for their turn or are at work. */
export const openRuns = (id: string): BotJobRow[] =>
  jobsIn(botHost.getDatabase(), ['queued', 'running']).filter(({ sourceId }) => sourceId === id);

/** Does this to the runs of a routine that have done nothing yet. */
export function eachUntouched(id: string, act: (run: BotJobRow) => void): void {
  for (const run of openRuns(id)) ifUntouched(run, () => act(run));
}

/** The owner deleted the routine, so nothing of it starts again: no run they had answered, and no
 * question is left that an answer would start one from. */
export function dropWaiting(id: string): void {
  for (const { id: asking } of askedBy(id)) cancelJob(asking);
  for (const run of openRuns(id)) onceOpen(run, () => cancelJob(run.id));
}

/** The owner changed the routine these were for. */
export const dropQueued = (id: string): void => eachUntouched(id, (run) => cancelJob(run.id));

/** The owner left its newest time out, and may have it back by the time a run is dropped. Which runs
 * went is kept, as they come back with it. */
export const dropLeftOut = (id: string, at: number): void =>
  eachUntouched(id, (run) => {
    const db = botHost.getDatabase();
    const gone = readRoutines(db).find((each) => each.id === id)?.letGo;
    if (gone?.at !== at) return;
    cancelJob(run.id);
    changeRoutine(db, id, { letGo: { ...gone, runs: [...gone.runs, run.id] } });
  });
