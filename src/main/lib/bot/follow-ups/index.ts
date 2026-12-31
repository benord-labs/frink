import { createHash, randomUUID } from 'node:crypto';
import type { BotSites } from '../../../../shared/types/bot';
import { clip } from '../../brief/asks';
import { readSeenAt } from '../home/store';
import { botHost } from '../host';
import { endRoutine, saveRoutine } from '../routines';
import { cancelJob, tellOwner } from '../runner';
import type { Look, Reminder } from '../scope';
import {
  besideId,
  besideSince,
  type BotJobRow,
  insertJob,
  jobsIn,
  lookNumber,
  moveJob,
  OPEN_STATES,
  ownKey,
  readRoutines,
  type StoredRoutine,
} from '../store';
import { laterAt, localTime } from '../when';
import { keepDailyLook } from './daily';
import {
  DAYTIME,
  droppedWords,
  isNight,
  MAX_OPEN,
  mayFollowUp,
  mayLook,
  saveMayLook,
  saveMayLookDaily,
  wasDropped,
} from './limits';
import { LOOK, MAX_LOOKS } from './rules';

// What the bot sets for itself is a one-off like the owner's own. Pages it read may have put it up to
// it, so how much, when and what it may do is limited here, not in its instructions.

const TITLE_MAX = 120;

type Own = NonNullable<StoredRoutine['own']>;
type Wish = Pick<StoredRoutine, 'name' | 'instructions' | 'sites' | 'appIds' | 'note'>;

export const REMINDER = 'reminder:';

const ownRoutines = (): StoredRoutine[] =>
  readRoutines(botHost.getDatabase()).filter(({ own }) => own);

/** What one set in the chat is about: its title, at a length every tool takes. */
export const chatSubject = (title: string): string =>
  `chat:${createHash('sha256').update(title.toLowerCase()).digest('hex').slice(0, 32)}`;

/** The time of one that may be set; refuses any other. */
function timeFor(id: string, time: string, { asked }: Own = {}): number {
  const at = laterAt(time, botHost.now());
  if (isNight(at) && !asked)
    throw new Error(`Pick a time between ${DAYTIME}, when the owner is awake.`);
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
  const id = (isReminder ? REMINDER : LOOK) + about;
  const at = timeFor(id, time, own);
  const when = { kind: 'once', at } as const;
  saveRoutine({ ...wish, id, when, isReminder }, { own, note });
  return localTime(at);
}

type Reach = Pick<StoredRoutine, 'instructions' | 'sites' | 'appIds'>;

/** Two that are the same: the words, and where they look. */
const reachOf = ({ instructions, sites, appIds }: Reach): string =>
  JSON.stringify([instructions, sites === 'any' ? sites : [...sites].sort(), [...appIds].sort()]);

/** Says which other one a new one takes the place of. */
function placeTaken(id: string, next: Reach): string {
  const before = ownRoutines().find((each) => each.id === id);
  if (!before || reachOf(before) === reachOf(next)) return '';
  const where = before.sites === 'any' ? '' : before.sites.join(', ');
  return ` It took the place of the one you had set: "${before.instructions}"${where && ` (${where})`} If that still matters too, set one that covers both.`;
}

/** What a job is about. Later runs of a task may see the same thing each time, and a look is still
 * about what the task before it was, so all of those count as one. */
function subjectOf({ id, sourceKind, sourceId }: BotJobRow): string {
  if (sourceKind !== 'routine') return id;
  return sourceId.startsWith(LOOK) ? sourceId.slice(LOOK.length) : sourceId;
}

/** What a reminder is about, where the job or its task set some before: each run sees the same things
 * again, and other ones too, so the bot says which it is. */
function reminderSubject(job: BotJobRow, { words, replaces }: Reminder): string {
  const about = `${subjectOf(job)}:`;
  const idStart = REMINDER + about;
  const waiting = readRoutines(botHost.getDatabase()).filter(({ id }) => id.startsWith(idStart));
  // First, so that one set in between does not move the numbers.
  const dropped = droppedWords(idStart);
  const known =
    waiting.find(({ instructions }) => instructions === words) ??
    waiting[(replaces ?? 0) - 1 - dropped.length];
  if (known) return known.id.slice(REMINDER.length);
  if (dropped.includes(words) || dropped[(replaces ?? 0) - 1]) {
    throw new Error('The owner dropped this lately, so do not set it again.');
  }
  const before = [
    ...dropped.map((each) => `${each} (the owner dropped this one)`),
    ...waiting.map(({ instructions }) => instructions),
  ];
  if (before.length === 0 || replaces === 0) return about + randomUUID().slice(0, 8);
  const list = before.map((line, index) => `${index + 1}. ${line}`).join('\n');
  throw new Error(
    `Not set yet. You had set these before:\n${list}\nIs yours about one of them? Then call this again with its number as replaces. If it is about something else, use 0.`,
  );
}

/** Sets a reminder for the owner in the middle of a job. Only a task has a text the owner agreed to,
 * so only there can it be one they asked for. */
export function remindFromJob(job: BotJobRow, reminder: Reminder): string {
  const { words, at, asked } = reminder;
  const wish = { name: clip(words, TITLE_MAX), instructions: words, sites: [], appIds: [] };
  const own = asked && job.sourceKind === 'routine' && lookNumber(job) === 0 ? { asked } : {};
  const due = save({ ...wish, note: null }, at, reminderSubject(job, reminder), own);
  return `Set. The owner is told on ${due}. Go on with the job.`;
}

/** Sets a reminder the owner did not ask for, about something they wrote to the bot. */
export function remindFromChat(name: string, words: string, at: string): string {
  const wish = { name, instructions: words, sites: [], appIds: [], note: null };
  const about = chatSubject(name);
  const instead = placeTaken(REMINDER + about, wish);
  const due = save(wish, at, about, {});
  return `Set. You remind the owner on ${due}. They did not ask for it, so tell them.${instead}`;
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
  const instead = placeTaken(LOOK + about, { instructions, sites, appIds });
  const due = save({ name, instructions, sites, appIds, note }, at, about, { look });
  return `Set. You look again on ${due}, and the owner hears of it only if there is something to tell.${instead}`;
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

/** Turning it off also drops the looks that wait, and stops any that began. */
export function allowLooks(may: boolean): void {
  saveMayLook(may);
  if (may) {
    saveMayLookDaily(true);
    return keepDailyLook();
  }
  for (const { id, isReminder } of ownRoutines()) if (!isReminder) endRoutine(id);
  for (const job of jobsIn(botHost.getDatabase(), OPEN_STATES)) {
    if (lookNumber(job) > 0) cancelJob(job.id);
  }
}

/** Tells the owner of someone who waits for them, whom a job met beside its own work. It stands in the
 * chat at once; `dismissed` holds back its alert, on the phone too, until one may come. */
export function tellBeside(job: BotJobRow, words: string): void {
  const now = botHost.now();
  insertJob(botHost.getDatabase(), {
    sourceKind: 'routine',
    sourceId: besideId(job),
    sourceName: job.sourceName,
    key: `${ownKey({}, now)}:${job.id}`,
    title: job.title,
    instructions: words,
    data: null,
    apps: [],
    sites: [],
    files: [],
    state: 'done',
    summary: words,
    dismissed: true,
    createdAt: now,
    endedAt: now,
  });
  alertHeld();
}

/** Alerts the owner to who waits for them, once that may be, unless they saw it in the chat. */
export function alertHeld(): void {
  const db = botHost.getDatabase();
  for (const { id, dismissed } of besideSince(db, readSeenAt(db))) {
    if (!dismissed) continue;
    if (!mayFollowUp({ isReminder: true })) return;
    // It is told now. The phone goes by that, and the chat shows the newest only.
    const now = botHost.now();
    const told = moveJob(db, id, ['done'], { dismissed: false, endedAt: now, createdAt: now });
    if (told) tellOwner(told);
  }
}
