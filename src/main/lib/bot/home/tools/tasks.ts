import log from 'electron-log';
import { listOpenTabs } from '../../../brief/open-tabs';
import { normalizeAgentUrl, toOrigin } from '../../../../../shared/lib/browser/origin';
import { chatLink } from '../../../../../shared/lib/chat-links';
import {
  type BotMode,
  type BotRepeat,
  type BotRoutineInput,
  type BotRoutineWhen,
  type BotSites,
} from '../../../../../shared/types/bot';
import { sitesText } from '../../../../../shared/lib/bot/sites-text';
import { type InstalledApp, installedApps } from '../../../apps/installed';
import { remindFromChat } from '../../follow-ups';
import { botHost } from '../../host';
import { nextRepeat, paceOf } from '../../repeat';
import { dayOf, startOfDay } from '../../repeat/day';
import { beginsAt } from '../../replies';
import { assertFits, comingUp, deleteRoutine, IS_OFF, saveRoutine, WAITS } from '../../routines';
import { cancelJob } from '../../runner';
import { isPublicSite } from '../../scope';
import {
  type BotJobRow,
  getJob,
  isNews,
  jobsIn,
  OPEN_STATES,
  readMemory,
  readPaused,
  readRoutines,
  shownJobs,
  wasReminded,
} from '../../store';
import { PROOF } from '../../tools';
import { laterAt, localTime, nextTimes, saysLeftOut } from '../../when';
import { knowRules, namesApp, namesSite, rulesOut } from '../avoid';
import { pendingJobs } from '../answers';
import { saidLately } from '../consent';
import { homeHost } from '../host';
import { tellDone } from '../own';
import { isLimitedTurn } from '../registry';
import { takeLeftOut } from '../shown';
import { OTHER_LOGIN, sharesLogin } from './chats';
import { lastNews, newsOfApp, newsWhen } from './news';
import { appName, asData, findAppCalled, needsYes, ToolRefusal } from './refusal';
import type { Input } from './schemas';

const ENDED_TOLD = 5;
const WAITING_TOLD = 8;
const WAITING_CHARS = 200;
/** Without it one reply in three linked nothing, and others asked each question a second time. */
const SHOWN_BELOW =
  'Under your reply each chat you link, with its question and the answers to press. So link every one in a single sentence, and leave out what it asks.';

const ADDRESS = /https?:\/\/[^\s"'<>)]+|\blocalhost(?::\d+)?|\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?/gi;

/** An address in the instructions that is on this computer or its network, which 'any' leaves out. */
function localAddress(instructions: string): string | undefined {
  return instructions.match(ADDRESS)?.find((address) => {
    const origin = toOrigin(/^https?:/i.test(address) ? address : `http://${address}`);
    return origin !== null && !isPublicSite(origin);
  });
}

/** Sites a job may act on. The owner's instructions can rule one out for good. */
export async function sitesFor({
  sites,
  instructions,
}: Pick<Input<'schedule'>, 'sites' | 'instructions'>): Promise<BotSites> {
  if (sites === 'any') {
    const local = localAddress(instructions);
    if (!local) return sites;
    throw new ToolRefusal(`'any' is only for sites on the internet. Name ${local} in sites.`);
  }
  const origins = [...new Set(sites.map((site) => normalizeAgentUrl(site).origin))];
  if (origins.length > 0) await knowRules();
  const banned = origins.find(rulesOut);
  if (banned) throw new ToolRefusal(`The owner's instructions rule out ${banned}.`);
  return origins;
}

/** The sites and apps of these that the owner did not write about. */
export function notNamed(sites: BotSites, appIds: string[]): string[] {
  const said = saidLately().join('\n');
  const known = `${said}\n${readMemory(botHost.getDatabase())}`;
  return [
    ...(sites === 'any' ? [] : sites.filter((origin) => !namesSite(known, origin))),
    ...appIds.map(appName).filter((app) => !namesApp(said, app)),
  ];
}

const TIMES_SHOWN = 3;

/** A rule by its next times and how often it comes, as one that is wrong may start out right. */
function repeatWords(when: BotRepeat): string {
  const now = botHost.now();
  const times = nextTimes({ when, since: now }, now, TIMES_SHOWN);
  const { daysAYear, timesADay } = paceOf(when);
  if (daysAYear === 365 && timesADay === 1 && !when.from && !when.until)
    return `every day at ${new Date(times[0]).toLocaleTimeString('en-GB', { timeStyle: 'short' })}`;
  const first = times.map(localTime).join(', then ');
  if (times.length < TIMES_SHOWN) return first;
  const end = when.until && new Date(startOfDay(when.until));
  const until = end ? ` until ${end.toLocaleDateString('en-GB', { dateStyle: 'medium' })}` : '';
  return `${first} and so on${until}, ${daysAYear} ${daysAYear === 1 ? 'day' : 'days'} a year`;
}

/** When a task starts, in words for the owner. */
function startWords(when: BotRoutineWhen): string {
  switch (when.kind) {
    case 'repeat':
      return repeatWords(when);
    case 'every':
      return `every ${when.minutes} minutes`;
    case 'once':
      return localTime(when.at);
    case 'event':
      return `each time ${appName(when.appId)} says: ${when.words ?? when.event}`;
  }
}

/** The sites of a task and what it can do there, which its own words can't change. */
function whereText(sites: BotSites, acts?: boolean): string {
  if (sites === 'any') return 'any public site, only to read and signed in nowhere';
  if (sites.length === 0) return '';
  return `${sitesText(sites)} (${acts === false ? 'I only read there' : 'I can act there as you'})`;
}

/** What a task will do, as it is stored. */
function taskCard({ name, instructions, when, sites, acts, appIds }: BotRoutineInput) {
  const uses =
    [whereText(sites, acts), ...appIds.map(appName)].filter(Boolean).join(', ') || 'nothing';
  return {
    title: `Set up “${name}”`,
    words: `When: ${startWords(when)}\nUses: ${uses}\nWhat I do: ${instructions}`,
    done: `“${name}” is set up.`,
  };
}

/** Tasks put to the owner for a yes, as they were then. */
const asked = new Map<string, BotRoutineInput>();

/** Without the hour it starts at, but with how often it comes that day. */
function daysOf(when: BotRoutineWhen) {
  if (when.kind === 'once') return when.kind;
  if (when.kind !== 'repeat') return when;
  const [, , ...days] = when.cron.trim().split(/\s+/);
  return { ...when, cron: [paceOf(when).timesADay, ...days] };
}

/** All a task does, but for the hour it starts at. */
const workOf = ({ name, instructions, when, sites, acts, appIds }: BotRoutineInput): string =>
  JSON.stringify([name, instructions, daysOf(when), sites, acts ?? true, appIds]);

/** An address in a task's words, as in shop.example or http://shop. Bare numbers are refused before. */
const NAMES_ADDRESS = /:\/\/|[\p{L}\p{N}]\.\p{L}{2}/u;

/** A task that can change nothing. On any site it is signed in nowhere. One that is sent to an address
 * could carry out in it what the bot has read, as when a page planted the task. */
const isLookUp = ({ name, instructions, sites, appIds, isReminder }: BotRoutineInput): boolean =>
  !isReminder &&
  (sites === 'any' || sites.length === 0) &&
  appIds.length === 0 &&
  !NAMES_ADDRESS.test(`${name}\n${instructions}`.normalize('NFKC'));

/** Whether a task only starts at another hour than before. */
function isOnlyMoved(task: BotRoutineInput): boolean {
  const was = readRoutines(botHost.getDatabase()).find(({ id }) => id === task.id);
  return was !== undefined && !was.isReminder && workOf(was) === workOf(task);
}

/** The task to save: one that takes no yes, or the one the owner said yes to, in the words it had when
 * they were asked. */
async function wantedTask(task: BotRoutineInput): Promise<BotRoutineInput> {
  // What it can do decides, and never whether the owner seems to have asked for it: a page could have
  // made the bot believe that.
  if (task.isReminder || isLookUp(task) || isOnlyMoved(task)) return task;
  const { id, name, instructions, when, sites, acts, appIds, isReminder } = task;
  const starts =
    when.kind === 'event'
      ? `It starts each time ${appName(when.appId)} says this, so tell them that too:\n${asData(when.words ?? '')}\n`
      : '';
  const key = `task:${JSON.stringify([id, name, when, sites, acts, appIds, isReminder])}`;
  await needsYes(key, {
    ...taskCard(task),
    ask: `A task that uses a site by name or an app, or goes to an address, takes the owner's yes, also when they asked for it. All of it:\n${instructions}\n${starts}`,
    onAsk: () => asked.set(key, task),
  });
  return asked.get(key) ?? task;
}

const hasNames = (sites: BotSites): boolean => sites !== 'any' && sites.length > 0;

/** Whether a task may change something on its sites; undefined where it has none with a name, and for
 * a task from before this was asked, which goes on as it was. */
function mayAct(sites: BotSites, { id, acts }: Input<'schedule'>): boolean | undefined {
  if (!hasNames(sites)) return undefined;
  const was = readRoutines(botHost.getDatabase()).find((task) => task.id === id);
  return acts ?? (was && hasNames(was.sites) ? was.acts : false);
}

function whenFor(when: Input<'schedule'>['when']): BotRoutineWhen {
  if (when.kind === 'event') return newsWhen(findAppCalled(when.app), when.event);
  if (when.kind === 'repeat') {
    const { step, from } = when;
    const first = step && from ? nextRepeat(when, startOfDay(from) - 1) : null;
    if (from && first !== null && dayOf(first) !== from) {
      const day = new Date(startOfDay(from)).toLocaleDateString('en-GB', { weekday: 'long' });
      throw new Error(`${from} is a ${day}, and the rule does not come then.`);
    }
    if (nextRepeat(when, botHost.now()) === null) throw new Error('That never comes again.');
  }
  if (when.kind !== 'once') return when;
  return { kind: 'once', at: laterAt(when.at, botHost.now()) };
}

/** Why a task has no next time, as the bot is told it. */
const heldBy = (whenSays?: string): string | undefined => {
  if (whenSays === IS_OFF) return 'It is left out until the owner wants it back.';
  return whenSays === WAITS
    ? 'It starts again once the owner has answered what it asked.'
    : whenSays;
};

/** When a task comes next, and for a rule also after that, as one that is wrong may start out right. */
function comesAt(id: string, nextAt: number): string {
  const routine = readRoutines(botHost.getDatabase()).find((each) => each.id === id);
  if (routine?.when.kind !== 'repeat') return localTime(nextAt);
  const times = nextTimes(routine, botHost.now(), TIMES_SHOWN).map(localTime);
  return `${times.join(', then ')}. Check that against what they asked for`;
}

function assertThere(id?: string): void {
  if (id !== undefined && !comingUp().some((task) => task.id === id)) throw noTask(id);
}

export async function schedule(input: Input<'schedule'>): Promise<string> {
  const { id, title: name, instructions, reminder: isReminder, apps } = input;
  if (input.unasked && isReminder && !id && input.when.kind === 'once') {
    return remindFromChat(name, instructions, input.when.at);
  }
  const uses = isReminder
    ? { sites: [], appIds: [] }
    : { sites: await sitesFor(input), appIds: apps.map((app) => findAppCalled(app).id) };
  // After the wait for the sites: meanwhile the time can pass, and the owner can drop it.
  assertThere(id);
  const when = whenFor(input.when);
  const acts = mayAct(uses.sites, input);
  const task = { id, name, instructions, when, acts, isReminder, ...uses };
  // Before the owner is asked for a yes, which is for one time.
  assertFits(task);
  const isNewLookUp = isLookUp(task) && !isOnlyMoved(task);
  const wanted = await wantedTask(task);
  // The owner can have dropped it, or set up others, while their answer was read.
  assertThere(id);
  assertFits(wanted);
  const saved = saveRoutine(wanted);
  if (isNewLookUp) {
    // All of its words, as nobody was asked.
    const done = `“${name}” is set up, ${startWords(when)}. It only looks things up, and you can remove it under Coming up. What it does: ${instructions}`;
    tellDone({ ...taskCard(task), done });
  }
  if (when.kind === 'event') return `Set up as ${saved}. It starts each time the app says so.`;
  const { nextAt = null, whenSays } = comingUp().find((each) => each.id === saved) ?? {};
  const idle = heldBy(whenSays) ?? 'It starts once you are woken up.';
  const next = nextAt === null ? idle : `Next: ${comesAt(saved, nextAt)}.`;
  return `Set up as ${saved}. ${next}`;
}

export const noTask = (id: string) =>
  new ToolRefusal(`There is no task ${id}. Call tasks to see them.`);

export function unschedule({ id }: Input<'unschedule'>): string {
  if (!comingUp().some((task) => task.id === id)) throw noTask(id);
  deleteRoutine(id);
  return 'Dropped.';
}

/** For an answer that waits for its time. */
function replyTime(job: BotJobRow): string | undefined {
  const at = job.state === 'queued' ? beginsAt(job) : null;
  return at === null ? undefined : localTime(at);
}

const isOver = (job: BotJobRow | undefined): boolean => !job || !OPEN_STATES.includes(job.state);

/** Only ever ends work, so it needs no yes. */
export function stop({ id }: Input<'stop'>): string {
  if (isOver(getJob(botHost.getDatabase(), id))) {
    throw new ToolRefusal('That is over, or never was. Call tasks to see what is open.');
  }
  cancelJob(id);
  return 'Stopped.';
}

/** The sites an app reads by itself, and whether the owner lets it. */
const readsOfApp = ({ local }: InstalledApp) =>
  local?.bot?.reads && { sites: local.bot.reads, on: local.bot.mode !== 'off' };

const MAY: Record<BotMode, Input<'set_app'>['may']> = { auto: 'always', ask: 'ask', off: 'never' };

const clip = (text: string): string =>
  text.length > WAITING_CHARS ? `${text.slice(0, WAITING_CHARS)}…` : text;

/** The owner's other chats that wait for them. What waits in the bot's own is listed by itself. */
async function waitingInOtherChats() {
  // Such a turn works on what may be a stranger's words, and can still search the web.
  if (isLimitedTurn())
    return {
      waitingInOtherChats: 'Not told in this reply, so do not say that nothing waits there.',
    };
  try {
    const rows = (await homeHost.waitingInFrink()).filter(
      ({ target }) => !('view' in target && target.view === 'bot'),
    );
    const tabs = listOpenTabs(botHost.getDatabase());
    const isSameLogin = sharesLogin(tabs);
    const listed = rows
      .slice(0, WAITING_TOLD)
      .map(({ chatId, subChatId, chat, project, title, why, since }) => {
        const tab = tabs.find(
          (each) => each.id === subChatId || (!subChatId && each.chatId === chatId),
        );
        const isOwn = isSameLogin(tab);
        return {
          chat: tab ? chatLink(clip(chat), tab.id) : clip(chat),
          project,
          needs: isOwn ? clip(title) : tab ? OTHER_LOGIN : 'Not shown to you.',
          why: isOwn && why !== null ? clip(why) : undefined,
          since: localTime(since),
        };
      });
    const more = rows.length - listed.length;
    return {
      waitingInOtherChats: listed,
      ...(listed.length > 0 && { ownerSees: SHOWN_BELOW }),
      ...(more > 0 && { andMoreWaiting: more }),
      // The brief leaves out what is older, and reading every old chat on each call would be slow.
      onlyFrom: 'the last 7 days. The brief has older ones under Show older questions.',
    };
  } catch (error) {
    log.warn('[bot] could not read what waits in other chats', error);
    return {
      waitingInOtherChats: 'Could not be read now, so do not say that nothing waits there.',
    };
  }
}

export async function tasks(): Promise<string> {
  // Before the rest, some of which is told only once.
  const elsewhere = await waitingInOtherChats();
  const db = botHost.getDatabase();
  const open = jobsIn(db, OPEN_STATES);
  const isWaiting = (state: string) => state === 'waiting' || state === 'needs_you';
  const next = comingUp();
  const leftOut = new Map(
    readRoutines(db).map(({ id, when, skips }) => {
      const repeats = when.kind !== 'once' && when.kind !== 'event';
      const days = repeats ? saysLeftOut(skips, botHost.now()) : [];
      return [id, days.length > 0 ? days : undefined];
    }),
  );
  const own = {
    now: localTime(botHost.now()),
    // Someone on a trip writes from their phone, and means the time where they are.
    clock: `Every time here is by the clock of the computer Frink runs on, which is set to ${new Intl.DateTimeFormat().resolvedOptions().timeZone}. The owner may be elsewhere.`,
    asleep: readPaused(db),
    comingUp: next.map(({ nextAt, lastRunAt, whenSays, when, ...task }) => ({
      ...task,
      when: when.kind === 'event' ? { kind: when.kind, event: when.event } : when,
      next: nextAt === null ? null : localTime(nextAt),
      held: when.kind === 'event' ? undefined : heldBy(whenSays),
      leftOut: leftOut.get(task.id),
    })),
  };
  const theirs = {
    // First, as what does not fit is cut off at the end, and this is told only once.
    shownButLeftOut: takeLeftOut(),
    startOnNews: next.flatMap(({ id, whenSays, when }) =>
      when.kind === 'event' ? [{ id, whenSays }] : [],
    ),
    waitingForTheOwner: pendingJobs().map(({ id, sourceName, title, question, state }) => ({
      id,
      from: sourceName,
      title,
      asks: state === 'waiting' ? 'May I? (yes or no)' : question,
    })),
    ...elsewhere,
    runningOrNext: open
      .filter(({ state }) => !isWaiting(state))
      .map((job) => ({ id: job.id, title: job.title, repliesAt: replyTime(job) })),
    endedAndAlreadyShown: shownJobs(db)
      .filter((job) => isOver(job) && !isNews(job))
      .slice(0, ENDED_TOLD)
      .map((job) => ({
        title: job.title,
        state: wasReminded(job)
          ? `reminder went off at ${localTime(job.endedAt ?? job.createdAt)}; whether they did it is not known`
          : job.state,
        said: job.question ?? job.summary?.split(PROOF)[0],
      })),
    apps: installedApps().map((app) => ({
      name: app.name,
      mayGiveYouWork: app.local?.bot?.sites.length
        ? MAY[app.local.bot.mode]
        : 'does not ask for any',
      readsPagesItself: readsOfApp(app),
      tells: newsOfApp(app),
    })),
    newsAlreadyShown: lastNews(),
  };
  return `${JSON.stringify(own)}\n${asData(JSON.stringify(theirs))}`;
}
