import log from 'electron-log';
import { listOpenTabs } from '../../../brief/open-tabs';
import { normalizeAgentUrl, toOrigin } from '../../../../../shared/lib/browser/origin';
import type {
  BotMode,
  BotRoutineInput,
  BotRoutineWhen,
  BotSites,
} from '../../../../../shared/types/bot';
import { type InstalledApp, installedApps } from '../../../apps/installed';
import { chatSubject, REMINDER, remindFromChat } from '../../follow-ups';
import { connectedKeptOut, looksIn } from '../../follow-ups/daily/kept-out';
import { lastLook } from '../../follow-ups/daily/last';
import { takeBack } from '../../follow-ups/limits';
import { DAILY_LOOK } from '../../follow-ups/rules';
import { botHost } from '../../host';
import { beginsAt } from '../../replies';
import { assertFits, comingUp, deleteRoutine, saveRoutine, skipDays } from '../../routines';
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
  shownJobs,
  wasReminded,
} from '../../store';
import { PROOF } from '../../tools';
import { laterAt, localTime, startOfDay } from '../../when';
import { namesApp, namesSite, rulesOut } from '../avoid';
import { pendingJobs } from '../answers';
import { agreedTo, asksForLater, newestWords, saidLately } from '../consent';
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

/** The task to save: one the owner asked for, on sites and with apps they wrote about, or the one
 * they said yes to, in the words it had when they were asked. A one-time reminder only tells them
 * something, so it takes no yes. On an app's news, one that only looks things up or reminds is saved
 * at once, and one that uses a site or an app always takes a yes. */
function wantedTask(task: BotRoutineInput): BotRoutineInput {
  const { id, name, instructions, when, sites, appIds, isReminder } = task;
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
  const key = `task:${JSON.stringify([id, when, sites, appIds, isReminder])}`;
  if (!agreedTo(key)) asked.set(key, task);
  needsYes(key, ask);
  return asked.get(key) ?? task;
}

function whenFor(when: Input<'schedule'>['when']): BotRoutineWhen {
  if (when.kind === 'event') return newsWhen(findAppCalled(when.app), when.event);
  if (when.kind !== 'once') return when;
  return { kind: 'once', at: laterAt(when.at, botHost.now()) };
}

/** Of a task that asked the owner something. */
const HELD = 'It starts again once the owner has answered what it asked.';

export function schedule(input: Input<'schedule'>): string {
  const { id, title: name, instructions, reminder: isReminder, apps } = input;
  if (id !== undefined && !comingUp().some((task) => task.id === id)) throw noTask(id);
  if (input.unasked && isReminder && !id && input.when.kind === 'once') {
    takeBack(REMINDER + chatSubject(name), newestWords());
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
  const idle = whenSays ? HELD : 'It starts once you are woken up.';
  const next = nextAt === null ? idle : `Next: ${localTime(nextAt)}.`;
  return `Set up as ${saved}. ${next}`;
}

const noTask = (id: string) => new ToolRefusal(`There is no task ${id}. Call tasks to see them.`);

export function unschedule({ id }: Input<'unschedule'>): string {
  if (!comingUp().some((task) => task.id === id)) throw noTask(id);
  deleteRoutine(id, newestWords());
  return 'Dropped.';
}

/** Only ever leaves some out, so it needs no yes. */
export function skip({ id, first, last, back }: Input<'skip'>): string {
  const task = comingUp().find((each) => each.id === id);
  if (!task) throw noTask(id);
  if (task.when.kind === 'once' || task.when.kind === 'event') {
    throw new ToolRefusal('That one does not repeat. Drop it with unschedule.');
  }
  const [from, until] = [startOfDay(first), startOfDay(last, 1)];
  if (until <= from) throw new ToolRefusal('last is before first.');
  if (until <= botHost.now()) {
    throw new ToolRefusal(`Those days are over. It is ${localTime(botHost.now())} now.`);
  }
  const out = skipDays(id, { from, until }, back).map(
    (days) => `${localTime(days.from)} until ${localTime(days.until)}`,
  );
  const nextAt = comingUp().find((each) => each.id === id)?.nextAt ?? null;
  const next = nextAt === null ? '' : ` Next: ${localTime(nextAt)}.`;
  return `Left out now: ${out.join('; ') || 'nothing'}.${next}`;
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
  const staysOutOf = connectedKeptOut();
  const own = {
    now: localTime(botHost.now()),
    // Someone on a trip writes from their phone, and means the time where they are.
    clock: `Every time here is by the clock of the computer Frink runs on, which is set to ${new Intl.DateTimeFormat().resolvedOptions().timeZone}. The owner may be elsewhere.`,
    asleep: readPaused(db),
    dailyLookStaysOutOf: staysOutOf.length
      ? staysOutOf.map(({ name, rule }) => ({ name, because: rule ?? 'they said so' }))
      : undefined,
    comingUp: next.map(({ nextAt, lastRunAt, whenSays, when, ...task }) => ({
      ...task,
      when: when.kind === 'event' ? { kind: when.kind, event: when.event } : when,
      next: nextAt === null ? null : localTime(nextAt),
      held: when.kind !== 'event' && whenSays ? HELD : undefined,
      ...(task.id === DAILY_LOOK && { readsIn: looksIn() }),
    })),
  };
  const theirs = {
    // First, as what does not fit is cut off at the end, and this is told only once.
    shownButLeftOut: takeLeftOut(),
    yourLastDailyLook: lastLook(),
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
