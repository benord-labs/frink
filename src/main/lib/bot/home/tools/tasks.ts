import log from 'electron-log';
import { listOpenTabs } from '../../../brief/open-tabs';
import { normalizeAgentUrl, toOrigin } from '../../../../../shared/lib/browser/origin';
import {
  type BotMode,
  type BotRoutineInput,
  type BotRoutineWhen,
  type BotSites,
} from '../../../../../shared/types/bot';
import { type InstalledApp, installedApps } from '../../../apps/installed';
import { remindFromChat } from '../../follow-ups';
import { botHost } from '../../host';
import { nextRepeat } from '../../repeat';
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
import { namesApp, namesSite, rulesOut } from '../avoid';
import { pendingJobs } from '../answers';
import {
  agreedTo,
  asksForLater,
  saidLately,
  saidSince,
  spend,
  wasShown,
  wordsOf,
} from '../consent';
import { homeHost } from '../host';
import { isLimitedTurn } from '../registry';
import { takeLeftOut } from '../shown';
import { OTHER_LOGIN, sharesLogin } from './chats';
import { lastNews, newsOfApp, newsWhen } from './news';
import { appName, asData, findAppCalled, needsYes, ToolRefusal } from './refusal';
import type { Input } from './schemas';

const ENDED_TOLD = 5;
const WAITING_TOLD = 8;
const WAITING_CHARS = 200;

const ADDRESS = /https?:\/\/[^\s"'<>)]+|\blocalhost(?::\d+)?|\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?/gi;

/** An address in the instructions that is on this computer or its network, which 'any' leaves out. */
function localAddress(instructions: string): string | undefined {
  return instructions.match(ADDRESS)?.find((address) => {
    const origin = toOrigin(/^https?:/i.test(address) ? address : `http://${address}`);
    return origin !== null && !isPublicSite(origin);
  });
}

/** Sites a job may act on. The owner's instructions can rule one out for good. */
export function sitesFor({
  sites,
  instructions,
}: Pick<Input<'schedule'>, 'sites' | 'instructions'>): BotSites {
  if (sites === 'any') {
    const local = localAddress(instructions);
    if (!local) return sites;
    throw new ToolRefusal(`'any' is only for sites on the internet. Name ${local} in sites.`);
  }
  const origins = [...new Set(sites.map((site) => normalizeAgentUrl(site).origin))];
  const memory = readMemory(botHost.getDatabase());
  const banned = origins.find((origin) => rulesOut(memory, origin));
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

/** Tasks put to the owner for a yes, as they were then. */
const asked = new Map<string, BotRoutineInput>();

const withoutWords = ({ id, name, when, sites, appIds, isReminder }: BotRoutineInput): string =>
  JSON.stringify([id, wordsOf(name).join(' ') || name, when, sites, appIds, isReminder]);

/** What the owner was asked about a task like this, and that is not saved yet. */
const alikeTo = (task: BotRoutineInput): string[] =>
  [...asked].flatMap(([key, each]) =>
    wasShown(key) && withoutWords(each) === withoutWords(task) ? [key] : [],
  );

/** Right after a yes the bot may pass a task on in other words. Once two that are alike wait, or the
 * owner wrote more, only the words they were asked with tell which one it means. */
function questionFor(task: BotRoutineInput): string {
  const alike = alikeTo(task);
  const [only] = alike;
  if (alike.length === 1 && agreedTo(only) && saidSince(only).length === 1) return only;
  return `task:${withoutWords(task)}:${task.instructions}`;
}

function settle(key: string): void {
  spend(key);
  asked.delete(key);
}

/** The task as the owner said yes to it. Without a yes they are asked first. */
function agreedTask(task: BotRoutineInput, ask: string): BotRoutineInput {
  const key = questionFor(task);
  if (!agreedTo(key)) {
    // What they answered with anything but a yes gives way to the new words.
    for (const old of alikeTo(task)) if (!agreedTo(old) && saidSince(old).length > 0) settle(old);
    asked.set(key, task);
  }
  needsYes(key, ask);
  const agreed = asked.get(key) ?? task;
  settle(key);
  return agreed;
}

/** The task to save: one the owner asked for, on sites and with apps they wrote about, or the one
 * they said yes to, in the words it had when they were asked. A one-time reminder only tells them
 * something, so it takes no yes. On an app's news, one that only looks things up or reminds is saved
 * at once, and one that uses a site or an app always takes a yes. */
function wantedTask(task: BotRoutineInput): BotRoutineInput {
  const { name, instructions, when, sites, appIds, isReminder } = task;
  const news = notNamed(sites, appIds);
  const onlyLooks = sites === 'any' || sites.length === 0;
  const onlyTells = isReminder && when.kind === 'once';
  const needsNoYes =
    when.kind === 'event'
      ? onlyLooks && appIds.length === 0
      : onlyTells || (news.length === 0 && asksForLater());
  if (needsNoYes) return task;
  const wish = when.kind === 'event' ? 'said yes to this' : 'asked for anything later';
  const lacks = news.length > 0 ? `named ${news.join(', ')}` : wish;
  const starts =
    when.kind === 'event'
      ? `It starts each time ${appName(when.appId)} says this, so tell them that too:\n${asData(when.words ?? '')}\n`
      : '';
  const ask = `The owner has not ${lacks}. Tell them in a few plain words what "${name}" would do, when and with what, and ask if you may set it up. All of it:\n${instructions}\n${starts}`;
  return agreedTask(task, ask);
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
  const times = nextTimes(routine, botHost.now(), 3).map(localTime);
  return `${times.join(', then ')}. Check that against what they asked for`;
}

export function schedule(input: Input<'schedule'>): string {
  const { id, title: name, instructions, reminder: isReminder, apps } = input;
  if (id !== undefined && !comingUp().some((task) => task.id === id)) throw noTask(id);
  if (input.unasked && isReminder && !id && input.when.kind === 'once') {
    return remindFromChat(name, instructions, input.when.at);
  }
  const when = whenFor(input.when);
  const uses = isReminder
    ? { sites: [], appIds: [] }
    : { sites: sitesFor(input), appIds: apps.map((app) => findAppCalled(app).id) };
  const task = { id, name, instructions, when, isReminder, ...uses };
  // Before the owner is asked for a yes, which is for one time.
  assertFits(task);
  const saved = saveRoutine(wantedTask(task));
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
          chat: clip(chat),
          project,
          needs: isOwn ? clip(title) : tab ? OTHER_LOGIN : 'Not shown to you.',
          why: isOwn && why !== null ? clip(why) : undefined,
          since: localTime(since),
        };
      });
    const more = rows.length - listed.length;
    return {
      waitingInOtherChats: listed,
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
      asks: state === 'waiting' ? 'May I? (yes, always or no)' : question,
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
