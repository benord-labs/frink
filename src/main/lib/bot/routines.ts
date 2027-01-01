import { randomUUID } from 'node:crypto';
import log from 'electron-log';
import type {
  BotNewsWhen,
  BotRoutineInput,
  BotRoutineWhen,
  BotTask,
} from '../../../shared/types/bot';
import { findApp, isWork, tellsOf } from '../apps/installed';
import { captureContained } from '../sentry';
import { mayFollowUp, noteDropped } from './follow-ups/limits';
import { isNight, LOOK } from './follow-ups/rules';
import { botHost } from './host';
import { lookEnds, ON_NEWS, REPEATS } from './prompt';
import { dayHasRoom, startOfToday, takeJob, tellOnceToday } from './requests';
import { botChanged, cancelJob, openedAt, tellOwner } from './runner';
import {
  type BotJobRow,
  changeRoutine,
  countJobsSince,
  deleteJob,
  findJobByKey,
  insertJob,
  jobsIn,
  lastRuns,
  type NewBotJob,
  newsRunKey,
  newsWithoutRun,
  isUnasked,
  ownKey,
  REMINDED_KEY,
  readPaused,
  readRoutines,
  saveRoutines,
  type Skip,
  type StoredRoutine,
  wasOpenAt,
} from './store';
import { dueTime, leaveOut, maxLate, nextTime, timesToday } from './when';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MINUTES = 24 * 60;
const FAILURES_BEFORE_WAIT = 3;
/** Tasks that repeat leave the rest of the day to apps and to what the owner asks for once. */
const REPEATS_A_DAY = 40;
const MISSED = 'Frink was closed or I was asleep when this was due.';
/** A reminder this late says so. */
const LATE_MS = 5 * MINUTE_MS;
const LATE = 'Sorry, this is late:';
/** Open questions of one task before it waits for an answer, so that they do not pile up. */
const MOST_ASKED = 3;
/** Over a day, so that the next run of a daily task can settle the question first. */
const ASK_AGAIN_MS = 25 * HOUR_MS;
const WEEK_MS = 7 * 24 * HOUR_MS;

/** After three failures in a row a routine waits an hour, then four; null while it need not wait. */
function retryAt({ id, since }: StoredRoutine): number | null {
  const runs = lastRuns(botHost.getDatabase(), id, since, FAILURES_BEFORE_WAIT + 1);
  const worked = runs.findIndex(({ state }) => state === 'done');
  const failures = worked === -1 ? runs.length : worked;
  if (failures < FAILURES_BEFORE_WAIT) return null;
  const wait = failures > FAILURES_BEFORE_WAIT ? 4 * HOUR_MS : HOUR_MS;
  const at = (runs[0].endedAt ?? 0) + wait;
  return at > botHost.now() ? at : null;
}

/** Whether the bot starts on this news by itself, as it is something the owner gave it to do. */
export const isGivenBy = ({ appId, event }: BotNewsWhen): boolean =>
  isWork(findApp(appId)?.local?.bot, event);

/** Whether the app may tell the owner this now, in the words they agreed to. Only then does it start
 * a task. */
export const isTold = (when: BotNewsWhen): boolean =>
  !isGivenBy(when) && tellsOf(findApp(when.appId)?.local?.bot).get(when.event) === when.words;

/** What the app says this news is, whether or not the owner turned it off. */
const listedWords = ({ appId, event }: BotNewsWhen): string | undefined =>
  new Map(Object.entries(findApp(appId)?.local?.bot?.tells ?? {})).get(event);

/** What a task waits for, in plain words. */
function whenSays(when: BotNewsWhen): string {
  const app = findApp(when.appId);
  if (!app) return 'Its app is gone';
  const words = listedWords(when);
  if (words === undefined) return `${app.name} doesn’t tell this anymore`;
  if (words !== when.words) return `${app.name} changed, so ask me for this again`;
  return `When ${app.name} says: ${words}${isTold(when) ? '' : ' (turned off)'}`;
}

/** What a task asked that the owner has yet to answer, oldest first. */
const askedBy = (id: string): BotJobRow[] =>
  jobsIn(botHost.getDatabase(), ['needs_you']).filter(({ sourceId }) => sourceId === id);

/** Its next run would only meet the same login, check or warning, or write the same message again; a
 * question in words leaves it the rest of its work. */
const holdsUp = ({ ask, preview }: BotJobRow): boolean => ask !== 'question' || preview !== null;

/** Whether a task waits for its owner. */
const isHeld = (asks: BotJobRow[]): boolean => asks.length >= MOST_ASKED || asks.some(holdsUp);

/** What the bot will do by itself, soonest first. It tells what it was asked to also while asleep. */
export function comingUp(): BotTask[] {
  const db = botHost.getDatabase();
  const isPaused = readPaused(db);
  const tasks = readRoutines(db).map((routine): BotTask => {
    const { id, name: title, instructions, when, sites, appIds, isReminder, lastRunAt } = routine;
    const task = { id, title, instructions, when, sites, appIds, isReminder, lastRunAt };
    const isOwn = isUnasked(routine);
    if (when.kind === 'event') return { ...task, isOwn, whenSays: whenSays(when), nextAt: null };
    if (isHeld(askedBy(id)))
      return { ...task, isOwn, whenSays: 'Waits for your answer', nextAt: null };
    const next = Math.max(nextTime(routine, botHost.now()) ?? 0, retryAt(routine) ?? 0);
    return { ...task, isOwn, nextAt: (isReminder && !isOwn) || !isPaused ? next : null };
  });
  return tasks.sort((a, b) => (a.nextAt ?? Infinity) - (b.nextAt ?? Infinity));
}

/** What a run is told of the other runs its task has. */
const ENDS: Record<BotRoutineWhen['kind'], string> = {
  daily: REPEATS,
  weekdays: REPEATS,
  weekly: REPEATS,
  monthly: REPEATS,
  every: REPEATS,
  once: '',
  event: ON_NEWS,
};

function jobOf(routine: StoredRoutine, key: string): Omit<NewBotJob, 'createdAt'> {
  const { look } = routine.own ?? {};
  return {
    sourceKind: 'routine',
    sourceId: routine.id,
    sourceName: routine.name,
    key,
    title: routine.name,
    instructions: routine.instructions + (look ? lookEnds(look) : ENDS[routine.when.kind]),
    data: routine.note,
    // One of its apps may have been removed since.
    apps: routine.appIds.flatMap((appId) => (findApp(appId) ? [{ appId, tools: null }] : [])),
    sites: routine.sites,
    files: [],
    state: 'queued',
  };
}

function remove(id: string): void {
  const db = botHost.getDatabase();
  saveRoutines(
    db,
    readRoutines(db).filter((routine) => routine.id !== id),
  );
}

/** Its time was used: a one-off is over with it. */
function spendTime({ id, when }: StoredRoutine): void {
  if (when.kind === 'once') remove(id);
  else changeRoutine(botHost.getDatabase(), id, { lastRunAt: botHost.now() });
}

/** Puts words about a routine in the chat without a run, and tells the owner. News does not disturb
 * them while the bot is asleep, so neither does what starts on it. */
function putInChat(
  routine: StoredRoutine,
  key: string,
  state: 'done' | 'failed',
  summary: string,
): void {
  const db = botHost.getDatabase();
  const now = botHost.now();
  const job = insertJob(db, {
    ...jobOf(routine, key),
    createdAt: now,
    endedAt: now,
    state,
    summary,
  });
  if (routine.when.kind !== 'event' || !readPaused(db)) tellOwner(job);
  botChanged();
}

/** Puts what came of a routine in the chat, for one that needs no run. */
function settleAtOnce(...said: Parameters<typeof putInChat>): void {
  spendTime(said[0]);
  putInChat(...said);
}

/** A one-off has no later run, so any question holds it up. */
function isBusy({ id, when }: StoredRoutine): boolean {
  const asks = askedBy(id);
  if (when.kind === 'once' ? asks.length > 0 : isHeld(asks)) return true;
  return jobsIn(botHost.getDatabase(), ['queued', 'running']).some(
    ({ sourceId }) => sourceId === id,
  );
}

/** Whether a run was not over at that time, though it may be by now. None was while Frink was closed. */
const wasBusy = (id: string, at: number): boolean =>
  at > openedAt() && wasOpenAt(botHost.getDatabase(), id, at);

/** The runs of a routine that have not started. */
const notStarted = (id: string): string[] =>
  jobsIn(botHost.getDatabase(), ['queued'])
    .filter(({ sourceId, chatId }) => sourceId === id && chatId === null)
    .map((job) => job.id);

/** The owner changed or deleted the routine these were for. */
function dropQueued(id: string): void {
  for (const run of notStarted(id)) cancelJob(run);
}

/** Why a one-off was never done. */
function whyMissed(routine: StoredRoutine): string {
  if (isBusy(routine))
    return 'Its last run was still open when this was due, so I didn’t start it.';
  return dayHasRoom() ? MISSED : 'I had done all my jobs for the day when this was due.';
}

/** Tells the owner what they wanted to be reminded of; one for a single time is told however late. */
function remind(routine: StoredRoutine, due: number): void {
  const late = botHost.now() - due;
  if (late > maxLate(routine.when) && routine.when.kind !== 'once') return;
  const words = late > LATE_MS ? `${LATE} ${routine.instructions}` : routine.instructions;
  settleAtOnce(routine, dueKey(routine, due), 'done', words);
}

/** Says in the chat, a day on, that a question still waits: once, and weekly while it holds the task
 * up. The words are a job that is done, as those of a reminder are, so the phone has them too. */
function askAgain(routine: StoredRoutine): void {
  const asks = askedBy(routine.id);
  // What holds the task up comes first: answering an older question would not start it again.
  const { id, startedAt, question } = asks.find(holdsUp) ?? asks.at(0) ?? {};
  const late = botHost.now() - (startedAt ?? Infinity) - ASK_AGAIN_MS;
  if (late < 0 || isNight(botHost.now())) return;
  const held = isHeld(asks);
  const key = `asks:${id}:${startedAt}:${held ? Math.floor(late / WEEK_MS) : 'open'}`;
  if (findJobByKey(botHost.getDatabase(), routine.id, key)) return;
  const words = held
    ? `I’ve stopped “${routine.name}” until you answer this:`
    : 'I still need your answer to this:';
  // Under a name of its own, as the task itself is not done.
  const reminder = { ...routine, name: `Reminder: ${routine.name}` };
  putInChat(reminder, key, 'done', `${words} ${question}`);
}

/** Starts a routine that is due, unless its last run is not over, it waits for the owner or the day is
 * full. */
function startDue(routine: StoredRoutine, due: number): void {
  const { id, when } = routine;
  const isOnce = when.kind === 'once';
  if (isBusy(routine) || (!isOnce && wasBusy(id, due))) {
    // A one-off has no later time, so it waits for its turn instead.
    if (isOnce) return;
    changeRoutine(botHost.getDatabase(), id, { skippedAt: due });
    botChanged();
  } else if (isOnce ? dayHasRoom() : timedHasRoom(routine)) {
    spendTime(routine);
    takeJob(jobOf(routine, dueKey(routine, due)));
  }
}

/** Starts a task once for each time its app told the news, oldest first. Only the next one gets a run,
 * and only when it may start, so that all is checked then. The others are found by a later look. */
function runOnNews(routine: StoredRoutine, when: BotNewsWhen): void {
  if (!isTold(when)) return;
  const db = botHost.getDatabase();
  const waiting = newsWithoutRun(db, routine, when);
  if (routine.isReminder) {
    for (const { id } of waiting)
      settleAtOnce(routine, newsRunKey(id), 'done', routine.instructions);
    return;
  }
  const next = waiting.at(0);
  if (!next || readPaused(db) || retryAt(routine) !== null) return;
  // One that waits for the owner's answer holds up no other.
  if (jobsIn(db, ['queued', 'running']).some(({ sourceId }) => sourceId === routine.id)) return;
  if (!newsHasRoom(routine)) return;
  spendTime(routine);
  takeJob({ ...jobOf(routine, newsRunKey(next.id)), says: next.summary, data: next.data });
}

/** Starts what waits for news, right after some came or a job ended. A task that trips takes nothing
 * with it: the next look starts it. */
export function startOnNews(): void {
  try {
    for (const routine of readRoutines(botHost.getDatabase())) {
      if (routine.when.kind === 'event') runOnNews(routine, routine.when);
    }
  } catch (error) {
    log.warn('[bot] news started no task', error);
    captureContained(error, { surface: 'bot', stage: 'news' });
  }
}

/** A changed task goes on with the news it has not begun on. Without its run, it is found again. */
function restartOnNews(routine: StoredRoutine, when: BotNewsWhen): void {
  for (const run of notStarted(routine.id)) {
    cancelJob(run);
    deleteJob(botHost.getDatabase(), run);
  }
  runOnNews(routine, when);
}

/** Once an app may not tell some news anymore, the tasks on it let go of what they had not begun: it
 * would be old by the time it may again. Once the news is another, or its app gone, they end. */
export function dropUntold(): void {
  const db = botHost.getDatabase();
  const now = botHost.now();
  for (const routine of readRoutines(db)) {
    const { id, name, when } = routine;
    if (when.kind !== 'event' || isTold(when)) continue;
    dropQueued(id);
    const isGiven = isGivenBy(when);
    const words = !isGiven && listedWords(when) === when.words ? when.words : null;
    changeRoutine(db, id, { when: { ...when, words }, newsSince: now });
    const app = findApp(when.appId)?.name;
    // Who removed the app knows; other words are easily missed.
    if (!app || words !== null || when.words === null) continue;
    const why = isGiven
      ? `I now start on what you give me in ${app} by myself, so “${name}” is no longer needed.`
      : `${app} changed what it tells, so I stopped “${name}”. Ask me again if you still want it.`;
    putInChat(routine, `ended:${now}`, 'done', why);
  }
}

/** A reminder for one time has a key of its own, as the routine that says what it was is gone by then. */
function dueKey(routine: StoredRoutine, due: number): string {
  const { own, when, isReminder } = routine;
  if (own && isUnasked(routine)) return ownKey(own, due);
  return isReminder && when.kind === 'once' ? REMINDED_KEY + due : `due:${due}`;
}

/** The time a routine is due for and did nothing about yet: the due time is the job's key. */
function openDue(routine: StoredRoutine): number | null {
  const due = dueTime(routine, botHost.now());
  if (due === null || due <= (routine.skippedAt ?? 0)) return null;
  return findJobByKey(botHost.getDatabase(), routine.id, dueKey(routine, due)) ? null : due;
}

/** Does what a routine is due for, once. */
function checkRoutine(routine: StoredRoutine): void {
  const now = botHost.now();
  const { when, isReminder } = routine;
  if (when.kind === 'event') return runOnNews(routine, when);
  const due = openDue(routine);
  if (due === null || (isUnasked(routine) && !mayFollowUp(routine))) return;
  if (isReminder) return remind(routine, due);
  // One of the bot's own is still worth it late, and nobody waits to hear that it was missed.
  if (now - due <= maxLate(when) || routine.own) {
    if (retryAt(routine) === null) startDue(routine, due);
    // Told, since no later time makes up for it.
  } else if (when.kind === 'once')
    settleAtOnce(routine, dueKey(routine, due), 'failed', whyMissed(routine));
}

/** Starts every routine that is due. Of the times missed while Frink was closed or the computer
 * slept, only the newest counts. */
export function checkRoutines(): void {
  const db = botHost.getDatabase();
  const isPaused = readPaused(db);
  for (const routine of readRoutines(db)) {
    if (!isPaused && routine.when.kind !== 'event') askAgain(routine);
    if (routine.isReminder || routine.when.kind === 'event' || !isPaused) checkRoutine(routine);
  }
}

/** How often an app will tell something is unknown: a task on news is sure of one run, and gets what
 * the others leave. */
const runsADay = ({ when, isReminder }: BotRoutineInput): number => {
  if (isReminder || when.kind === 'once') return 0;
  return when.kind === 'every' ? DAY_MINUTES / when.minutes : 1;
};

/** The runs a task at a set time may still start today: one that is due now, and those to come. */
function runsLeftToday(routine: StoredRoutine): number {
  const { when, isReminder } = routine;
  if (isReminder || when.kind === 'event' || when.kind === 'once') return 0;
  const now = botHost.now();
  const due = openDue(routine);
  const isDue = due !== null && now - due <= maxLate(when);
  return Number(isDue) + timesToday(routine, now);
}

const runsSince = (since: number, runs: 'timed' | 'news'): number =>
  countJobsSince(botHost.getDatabase(), since, runs);

/** Whether one more run today leaves the other tasks at set times all of theirs. */
function sparesOthers(id: string): boolean {
  const today = startOfToday();
  const others = readRoutines(botHost.getDatabase()).filter((routine) => routine.id !== id);
  const kept = others.reduce((sum, other) => sum + runsLeftToday(other), 0);
  return runsSince(today, 'timed') + runsSince(today, 'news') + kept < REPEATS_A_DAY;
}

/** Whether a task at a set time may start today. News leaves it its runs, so it only has to fit in
 * when it was saved after the news that ran. */
function timedHasRoom({ id, since }: StoredRoutine): boolean {
  const today = startOfToday();
  if (!dayHasRoom() || runsSince(today, 'timed') >= REPEATS_A_DAY) return false;
  const isKept = runsSince(today, 'news') === 0 || runsSince(Math.max(today, since), 'news') > 0;
  return isKept || sparesOthers(id);
}

/** Whether another run may start on news today. The owner is told once that the rest waits. */
function newsHasRoom({ id, name }: StoredRoutine): boolean {
  if (!dayHasRoom()) return false;
  if (sparesOthers(id)) return true;
  const words = `That was a lot of “${name}” today. I’ll do the rest tomorrow.`;
  tellOnceToday('newsHeld', words);
  return false;
}

/** Refuses a task that would leave no runs for the others. */
export function assertFits(routine: BotRoutineInput): void {
  const runs = runsADay(routine);
  const others = readRoutines(botHost.getDatabase()).filter(({ id }) => id !== routine.id);
  const left = REPEATS_A_DAY - others.reduce((sum, other) => sum + runsADay(other), 0);
  if (runs === 0 || runs <= left) return;
  const limit = `All tasks that repeat may run ${REPEATS_A_DAY} times a day together.`;
  const minutes = left >= 1 ? Math.ceil(DAY_MINUTES / left) : null;
  const next = minutes
    ? `Every ${minutes} minutes is the most often that fits this one: use that, and tell the owner.`
    : 'There is no room for this one: ask the owner which task to drop or run less often.';
  throw new Error(`${limit} ${next}`);
}

const isSameNews = (one: BotRoutineWhen | undefined, other: BotNewsWhen): boolean =>
  one?.kind === 'event' &&
  one.appId === other.appId &&
  one.event === other.event &&
  one.words === other.words;

/** Adds a routine, or changes the one it names; returns its id. Without `own` it is the owner's; the
 * bot's own keep the id they come with. */
export function saveRoutine(
  { id, ...input }: BotRoutineInput,
  own?: Required<Pick<StoredRoutine, 'own' | 'note'>>,
): string {
  assertFits({ id, ...input });
  const db = botHost.getDatabase();
  const routines = readRoutines(db);
  const index = routines.findIndex((routine) => routine.id === id);
  const known = routines[index];
  const isSameWork = known?.instructions === input.instructions;
  const { when } = input;
  const now = botHost.now();
  const routine: StoredRoutine = {
    ...input,
    id: known?.id ?? (own && id) ?? randomUUID(),
    lastRunAt: known?.lastRunAt ?? null,
    skippedAt: known?.skippedAt ?? null,
    note: isSameWork ? known.note : null,
    since: now,
    newsSince: now,
    own: undefined,
    skips: known?.skips,
    ...own,
  };
  const goesOn = when.kind === 'event' && isSameNews(known?.when, when);
  if (goesOn) routine.newsSince = known.newsSince;
  saveRoutines(db, known ? routines.with(index, routine) : [...routines, routine]);
  if (goesOn) restartOnNews(routine, when);
  else dropQueued(routine.id);
  botChanged();
  return routine.id;
}

/** Leaves out what would come in those days, or brings it back, and returns all that still is. */
export function skipDays(id: string, days: Skip, isBack: boolean): Skip[] {
  const db = botHost.getDatabase();
  const now = botHost.now();
  const known = readRoutines(db).find((routine) => routine.id === id)?.skips;
  const skips = leaveOut(known, days, isBack, now);
  changeRoutine(db, id, { skips });
  // A run that waits for its turn goes too, if it is of those days.
  if (!isBack && now >= days.from && now < days.until) dropQueued(id);
  botChanged();
  return skips.filter(({ until }) => until > now);
}

export function endRoutine(id: string): void {
  remove(id);
  dropQueued(id);
  botChanged();
}

/** The owner drops a routine, and with it the look the bot set about it, unless they made that theirs. */
export function deleteRoutine(id: string): void {
  const routines = readRoutines(botHost.getDatabase());
  const own = routines.find((each) => each.id === id && each.own);
  endRoutine(id);
  if (own) return noteDropped(id, own.instructions);
  const look = LOOK + id;
  if (routines.some((each) => each.id === look && !each.own)) return;
  // Also when none waits: a run that is not over yet could set one.
  noteDropped(look);
  endRoutine(look);
}
