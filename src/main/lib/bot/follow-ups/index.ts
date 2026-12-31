import { createHash } from 'node:crypto';
import type { BotSites } from '../../../../shared/types/bot';
import { clip } from '../../brief/asks';
import { botHost } from '../host';
import { endRoutine, saveRoutine } from '../routines';
import { cancelJob } from '../runner';
import type { Look, Reminder } from '../scope';
import {
  type BotJobRow,
  jobsIn,
  lookNumber,
  OPEN_STATES,
  readRoutines,
  type StoredRoutine,
} from '../store';
import { laterAt, localTime } from '../when';
import { DAYTIME, isNight, MAX_OPEN, mayLook, saveMayLook, wasDropped } from './limits';
import { LOOK, MAX_LOOKS } from './rules';

// What the bot sets for itself is a one-off like the owner's own. Pages it read may have put it up to
// it, so how much, when and what it may do is limited here, not in its instructions.

const TITLE_MAX = 120;

type Own = NonNullable<StoredRoutine['own']>;
type Wish = Pick<StoredRoutine, 'name' | 'instructions' | 'sites' | 'appIds' | 'note'>;

const ownRoutines = (): StoredRoutine[] =>
  readRoutines(botHost.getDatabase()).filter(({ own }) => own);

/** What one set in the chat is about: its title, at a length every tool takes. */
export const chatSubject = (title: string): string =>
  `chat:${createHash('sha256').update(title.toLowerCase()).digest('hex').slice(0, 32)}`;

/** The time of one that may be set; refuses any other. */
function timeFor(id: string, time: string): number {
  const at = laterAt(time, botHost.now());
  if (isNight(at)) throw new Error(`Pick a time between ${DAYTIME}, when the owner is awake.`);
  if (wasDropped(id)) throw new Error('The owner dropped this lately, so do not set it again.');
  const known = readRoutines(botHost.getDatabase()).find((each) => each.id === id);
  if (known && !known.own) {
    throw new Error(
      'The owner changed the one you had set, so it is theirs now. Leave it as it is.',
    );
  }
  if (!known && ownRoutines().length >= MAX_OPEN) {
    throw new Error('Too many you set yourself wait already. Say it to the owner instead.');
  }
  return at;
}

/** Saves one, in place of the earlier one about the same; says when it is due. */
function save({ note, ...wish }: Wish, time: string, about: string, own: Own): string {
  const isReminder = own.look === undefined;
  const id = (isReminder ? 'reminder:' : LOOK) + about;
  const at = timeFor(id, time);
  const when = { kind: 'once', at } as const;
  saveRoutine({ ...wish, id, when, isReminder }, { own, note });
  return localTime(at);
}

/** What a job is about. Later runs of a task may see the same thing each time, and a look is still
 * about what the task before it was, so all of those count as one. */
function subjectOf({ id, sourceKind, sourceId }: BotJobRow): string {
  if (sourceKind !== 'routine') return id;
  return sourceId.startsWith(LOOK) ? sourceId.slice(LOOK.length) : sourceId;
}

/** Sets a reminder for the owner in the middle of a job. */
export function remindFromJob(job: BotJobRow, { words, at }: Reminder): string {
  const wish = { name: clip(words, TITLE_MAX), instructions: words, sites: [], appIds: [] };
  const due = save({ ...wish, note: null }, at, subjectOf(job), {});
  return `Set. The owner is told on ${due}. Go on with the job.`;
}

type LookAt = Look & { title: string; sites: BotSites; appIds: string[]; about: string };

/** Refuses a look that may not be set. */
export function assertMayLook({ about, at }: Pick<LookAt, 'about' | 'at'>): void {
  if (!mayLook()) {
    throw new Error('The owner turned off that you look at things again by yourself.');
  }
  timeFor(LOOK + about, at);
}

/** The bot looks at something again later, by itself: once, out of sight, and only to read. */
export function lookAgain(wish: LookAt, look = 1): string {
  assertMayLook(wish);
  const { title: name, what: instructions, saw: note, at, sites, appIds, about } = wish;
  const due = save({ name, instructions, sites, appIds, note }, at, about, { look });
  return `Set. You look again on ${due}, and the owner hears of it only if there is something to tell.`;
}

/** How a job sets another look, with no more than it has itself. Not for an app's job: what that is
 * about came from strangers, and the app follows it up by itself. */
export function lookerFor(job: BotJobRow): ((look: Look) => string) | undefined {
  const { title, sites, apps, sourceKind } = job;
  const number = lookNumber(job) + 1;
  if (sourceKind !== 'routine' || number > MAX_LOOKS || !mayLook()) return undefined;
  const appIds = apps.map(({ appId }) => appId);
  return (look) => lookAgain({ ...look, title, sites, appIds, about: subjectOf(job) }, number);
}

/** What waits under that title, set in the chat. */
export const waitingLook = (title: string): StoredRoutine | undefined =>
  ownRoutines().find(({ id }) => id === LOOK + chatSubject(title));

/** Turning it off also drops the looks that wait, and stops any that began. */
export function allowLooks(may: boolean): void {
  saveMayLook(may);
  if (may) return;
  for (const { id, isReminder } of ownRoutines()) if (!isReminder) endRoutine(id);
  for (const job of jobsIn(botHost.getDatabase(), OPEN_STATES)) {
    if (lookNumber(job) > 0) cancelJob(job.id);
  }
}
