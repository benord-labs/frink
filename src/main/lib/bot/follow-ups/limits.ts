import { getPreference, setPreference } from '../../db/repos/composer-settings';
import { readSeenAt } from '../home/store';
import { botHost } from '../host';
import { heldUntil } from '../limit';
import { startOfToday } from '../requests';
import {
  countLooksSince,
  countOwnToldSince,
  jobsIn,
  lookNumber,
  OPEN_STATES,
  readPaused,
  type StoredRoutine,
} from '../store';

/** What waits longer than this is a list nobody reads. */
export const MAX_OPEN = 10;
/** Each look is a run of an agent on the owner's plan, which they did not ask for. */
const LOOKS_A_DAY = 6;
/** Told this often without a look from the owner, a third would be nagging. */
const MAX_UNSEEN = 2;
/** The owner did not pick these times, so none is in the night. */
const DAY_BEGINS = 8;
const DAY_ENDS = 22;
export const DAYTIME = `${DAY_BEGINS}:00 and ${DAY_ENDS}:00`;

const LOOKS_KEY = 'bot.ownLooks';
/** Whether the bot may look at things again by itself; the owner can turn it off. */
export const mayLook = (): boolean =>
  getPreference<boolean>(botHost.getDatabase(), LOOKS_KEY) ?? true;
export const saveMayLook = (may: boolean): void =>
  setPreference(botHost.getDatabase(), LOOKS_KEY, may);

const DROPPED_KEY = 'bot.ownDropped';
/** A task that repeats may see something else worth it by then. */
const DROPPED_FOR_MS = 7 * 24 * 60 * 60_000;
/** `upon` is the owner's message on which the bot dropped it; none where they did so themselves. */
type Dropped = { id: string; at: number; words?: string; upon?: string };
const dropped = (): Dropped[] =>
  (getPreference<Dropped[]>(botHost.getDatabase(), DROPPED_KEY) ?? []).filter(
    ({ at }) => botHost.now() - at < DROPPED_FOR_MS,
  );
/** What the owner dropped does not soon come back by itself. */
export const wasDropped = (id: string): boolean => dropped().some((each) => each.id === id);
export const noteDropped = (id: string, words?: string, upon?: string): void =>
  setPreference(botHost.getDatabase(), DROPPED_KEY, [
    ...dropped(),
    { id, at: botHost.now(), words, upon },
  ]);
/** What the bot dropped and sets again upon one message, it only changes: the owner dropped nothing. */
export function takeBack(id: string, upon: string | undefined): void {
  if (upon === undefined) return;
  const left = dropped().filter((each) => each.id !== id || each.upon !== upon);
  setPreference(botHost.getDatabase(), DROPPED_KEY, left);
}
/** What those with an id that begins so said, before the owner dropped them. */
export const droppedWords = (idStart: string): string[] =>
  dropped().flatMap(({ id, words }) => (words && id.startsWith(idStart) ? [words] : []));

const DAILY_KEY = 'bot.dailyLook';
/** Whether the bot may look over everything once a day. Turned off, it stays off until the owner says
 * otherwise. */
export const mayLookDaily = (): boolean =>
  mayLook() && (getPreference<boolean>(botHost.getDatabase(), DAILY_KEY) ?? true);
export const saveMayLookDaily = (may: boolean): void =>
  setPreference(botHost.getDatabase(), DAILY_KEY, may);

export function isNight(at: number): boolean {
  const hour = new Date(at).getHours();
  return hour < DAY_BEGINS || hour >= DAY_ENDS;
}

/** Whether the bot may now do this, which it set for itself. What may not waits, and is not lost. */
export function mayFollowUp({ isReminder }: Pick<StoredRoutine, 'isReminder'>): boolean {
  const db = botHost.getDatabase();
  if (readPaused(db) || isNight(botHost.now())) return false;
  if (!isReminder && countLooksSince(db, startOfToday()) >= LOOKS_A_DAY) return false;
  // One that still runs may have something to tell too.
  const running = jobsIn(db, OPEN_STATES).filter(
    (job) => lookNumber(job) > 0 && (job.state === 'running' || heldUntil() === null),
  ).length;
  return countOwnToldSince(db, readSeenAt(db)) + running < MAX_UNSEEN;
}
