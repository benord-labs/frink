import { readSeenAt } from '../home/store';
import { botHost } from '../host';
import { countOwnToldSince, readPaused } from '../store';

/** What waits longer than this is a list nobody reads. */
export const MAX_OPEN = 10;
/** Told this often without a look from the owner, a third would be nagging. */
const MAX_UNSEEN = 2;
/** The owner did not pick these times, so none is in the night. */
const DAY_BEGINS = 8;
const DAY_ENDS = 22;
export const DAYTIME = `${DAY_BEGINS}:00 and ${DAY_ENDS}:00`;

export function isNight(at: number): boolean {
  const hour = new Date(at).getHours();
  return hour < DAY_BEGINS || hour >= DAY_ENDS;
}

/** Whether the bot may now do what it set for itself. What may not waits, and is not lost. */
export function mayFollowUp(): boolean {
  const db = botHost.getDatabase();
  if (readPaused(db) || isNight(botHost.now())) return false;
  return countOwnToldSince(db, readSeenAt(db)) < MAX_UNSEEN;
}
