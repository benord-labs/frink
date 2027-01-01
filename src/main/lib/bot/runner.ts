import { setTimeout as sleep } from 'node:timers/promises';
import { TRPCError } from '@trpc/server';
import log from 'electron-log';
import type { BotJobState } from '../../../shared/types/bot';
import { Listeners } from '../../../shared/utils/listeners';
import { findApp, isWork } from '../apps/installed';
import { getChatById } from '../db/repos/chats';
import { setChatAiAccount } from '../db/repos/project-ai-accounts';
import { captureContained } from '../sentry';
import { servicesFor } from './follow-ups/daily/last';
import { DAILY_LOOK, isNight, LOOKS_NOW } from './follow-ups/rules';
import { botHost } from './host';
import { heldUntil, holdForLimit, loginNow } from './limit';
import { rulesOut } from './home/avoid';
import { keepPicture } from './home/files';
import { readProfile } from './home/store';
import { foundBefore } from './news/known';
import { notePages } from './pages';
import { botPrompt, jobMessage } from './prompt';
import { isAsked, type OpenQuestion, openQuestions, settleQuestions } from './questions';
import { beginsAt } from './replies';
import { type BotOutcome, type BotScope, type Look, openBotScope, type Reminder } from './scope';
import { answerHeld } from './sends';
import { PROOF } from './tools';
import {
  besideId,
  besideSince,
  type BotChat,
  type BotJobRow,
  changeRoutine,
  claudeLogin,
  createJobChat,
  getJob,
  isNews,
  isSignedOut,
  jobsIn,
  lookNumber,
  moveJob,
  OPEN_STATES,
  readMemory,
  readPaused,
} from './store';
import { localTime } from './when';

const MAX_RUNNING = 2;
/** Someone who still waits after this may be told of again, as the owner can have forgotten. */
const TOLD_MS = 7 * 86_400_000;
const TOLD_MAX = 20;
export const MOVED_ON = 'That job has moved on. Look at it again.';

/** Injection seam for tests; production keeps the defaults. */
export const BOT_TIMING = {
  /** How long it may work on its own, with the computer awake; the owner's answer starts it anew. */
  jobLimitMs: 20 * 60_000,
  /** How long the agent may keep talking once it has ended its job. */
  lingerMs: 30_000,
  pollMs: 250,
  /** How long to wait for a turn that is over to write how it ended. */
  settleMs: 10_000,
};

/** How one turn of a job ended. */
type JobEnd = Pick<BotJobRow, 'summary' | 'question' | 'ask' | 'about' | 'nothingNew'> & {
  /** What a task keeps for its next run. */
  note?: string | null;
  /** The words a question is about. */
  preview?: string | null;
  state: Extract<BotJobState, 'queued' | 'done' | 'failed' | 'cancelled' | 'needs_you'>;
};

const NOTHING_SAID = { summary: null, question: null, ask: null, about: null, nothingNew: false };
const failed = (summary: string): JobEnd => ({ ...NOTHING_SAID, state: 'failed', summary });
const TOO_LONG = failed('It took over 20 minutes, so I stopped.');
const CANCELLED: JobEnd = { ...NOTHING_SAID, state: 'cancelled' };
const NO_LOGIN = failed('I need a Claude login. Add one, then try again.');
const NOT_ALLOWED = failed('The app may no longer use me on these sites.');
const NO_OUTCOME = 'I stopped before it was done.';
const CUT_OFF = failed('Frink closed in the middle of it, so part of it may be done already.');

/** Claude's usage limit ended the turn before it did anything, so the job has its turn again. */
const AFTER_LIMIT: JobEnd = { ...NOTHING_SAID, state: 'queued' };

type Working = { sourceId: string; stop: (end: JobEnd) => void; over: Promise<void> };

const working = new Map<string, Working>();
const listeners = new Listeners();
let stopped = true;
let opened = 0;
type Hooks = {
  /** Each time a job ends: may add what waited for that. */
  startMore: () => void;
  /** A job sets a reminder for the owner. */
  remind: (job: BotJobRow, reminder: Reminder) => string;
  /** What sets another look for a job; undefined for one that may set none. */
  lookerFor: (job: BotJobRow) => ((look: Look) => string) | undefined;
  /** A job came across someone who waits for the owner. */
  tellBeside: (job: BotJobRow, words: string) => void;
  /** Tells what the bot found by itself, once that may be. */
  alertHeld: () => void;
};
let hooks: Hooks | undefined;
let nextLook: NodeJS.Timeout | undefined;

/** When this Frink took up its work. */
export const openedAt = (): number => opened;

/** Runs after any change to what the bot's page shows; returns the unsubscribe. */
export function onBotChanged(listener: () => void): () => void {
  return listeners.subscribe(listener);
}

export function botChanged(): void {
  for (const listener of listeners) listener();
  botHost.briefChanged();
}

/** Whether this is something the owner gave the bot to do in an app. They know, so its reply is what
 * they hear of it. */
const isGiven = ({ sourceId, instructions }: BotJobRow): boolean =>
  isWork(findApp(sourceId)?.local?.bot, instructions);

/** What a job has to tell the owner now, if anything. What an app asked for ends quietly; what a task
 * found, and what an app tells, is what the owner wanted to hear. */
function newsOf(job: BotJobRow): string | null {
  const { sourceKind, sourceName, title, state, summary, nothingNew, dismissed } = job;
  // It can wait until the owner next opens the chat.
  if (job.sourceId === DAILY_LOOK && job.key.startsWith(LOOKS_NOW)) return null;
  if (isNews(job)) {
    if (isGiven(job)) return null;
    const found = foundBefore(job);
    return `${sourceName}: ${summary}${found ? `\n${found}` : ''}`;
  }
  if (state === 'waiting') return `${sourceName} asks: ${title}. Shall I?`;
  if (state === 'needs_you') return `I need you for this: ${title}`;
  // Nobody asked for the bot's own look, so nobody misses it.
  if (state === 'failed') return lookNumber(job) > 0 ? null : `I couldn’t finish this: ${title}`;
  const isTold = state === 'done' && sourceKind === 'routine' && !nothingNew && !dismissed;
  return isTold ? (summary?.split(PROOF)[0] ?? null) : null;
}

/** Tells the owner outside Frink, in the bot's name. */
export function tellOwner(job: BotJobRow): void {
  const news = newsOf(job);
  if (news) botHost.notify(readProfile(botHost.getDatabase()).name, news);
}

/** Whether that is worth telling, for the phone. */
export const isTold = (job: BotJobRow): boolean => newsOf(job) !== null;

function endFrom({ outcome, subChatId, held }: BotScope, login: string): JobEnd {
  if (outcome === null) {
    const limit = botHost.limitBeforeWork(subChatId);
    if (limit) {
      holdForLimit(limit.resetsAt, login);
      return AFTER_LIMIT;
    }
    const why = botHost.turnError(subChatId);
    return failed(why ? `${NO_OUTCOME} ${why.slice(0, 300)}` : NO_OUTCOME);
  }
  if ('question' in outcome) {
    // Frink adds the words itself: the owner says yes to them, not to what the agent says of them.
    const preview = outcome.ask === 'question' && held ? { preview: held } : {};
    return { ...NOTHING_SAID, ...outcome, ...preview, state: 'needs_you' };
  }
  const { ok, summary, nothingNew, note } = outcome;
  // Without a note, what the owner was told is what the next run compares with.
  const kept = note ?? (ok && !nothingNew ? summary : null);
  return { ...NOTHING_SAID, state: ok ? 'done' : 'failed', summary, nothingNew, note: kept };
}

/** The owner may have changed the app's sites, or turned it off, since the job was asked for. */
function stillAllowed({ sourceKind, sourceId, sites }: BotJobRow): boolean {
  if (sourceKind === 'routine') return true;
  const rule = findApp(sourceId)?.local?.bot;
  if (!rule || rule.mode === 'off' || sites === 'any') return false;
  return sites.every((site) => rule.sites.includes(site));
}

/** Settles once the turn is over, stopping it when the job was stopped or already said its end. */
async function untilTurnOver(scope: BotScope, signal: AbortSignal): Promise<void> {
  let endedAt: number | null = null;
  while (botHost.isTurnRunning(scope.subChatId)) {
    if (scope.outcome) endedAt ??= botHost.now();
    const lingers = endedAt !== null && botHost.now() - endedAt >= BOT_TIMING.lingerMs;
    if (signal.aborted || lingers) await botHost.stopTurn(scope.subChatId);
    await sleep(BOT_TIMING.pollMs);
  }
  if (scope.outcome) return;
  for (let left = BOT_TIMING.settleMs; left > 0; left -= BOT_TIMING.pollMs) {
    if (!botHost.isSettling(scope.subChatId)) return;
    await sleep(BOT_TIMING.pollMs);
  }
}

/** The chat this turn runs in. One from an earlier turn moves along when the owner picked another
 * login since, or it would go on meeting the old one's limit. */
async function chatFor(job: BotJobRow, login: string): Promise<BotChat> {
  const db = botHost.getDatabase();
  const { chatId, subChatId } = job;
  if (!chatId || !subChatId) return createJobChat(db, job, login);
  const isOnIt = (await getChatById(db, chatId))?.accountId === login;
  if (!isOnIt) {
    await setChatAiAccount(db, chatId, login);
    await botHost.dropSession(subChatId);
  }
  return { chatId, subChatId };
}

/** What a job may do. One that only reads just gets the app tools that say they do. */
async function limitsOf(
  job: BotJobRow,
): Promise<Pick<BotScope, 'apps' | 'sites' | 'isLook' | 'isSignedOut'>> {
  const { apps, sites } = job;
  const ways = { isLook: lookNumber(job) > 0, isSignedOut: isSignedOut(job) };
  // It reads the owner's services, so it gets nothing that could carry their words elsewhere.
  if (job.sourceId === DAILY_LOOK) return { ...ways, isLook: true, apps: [], sites: new Set() };
  if (sites !== 'any' && !ways.isLook) return { ...ways, apps, sites: new Set(sites) };
  const reading = apps.map(async ({ appId }) => ({
    appId,
    tools: await botHost.readOnlyTools(appId),
  }));
  const except = (origin: string) => rulesOut(readMemory(botHost.getDatabase()), origin);
  const read = await Promise.all(reading);
  return { ...ways, apps: read, sites: sites === 'any' ? { except } : new Set(sites) };
}

/** Closes the earlier questions the agent saw were settled, and the pages they were asked from. */
function closeSettled(sourceId: string, given: OpenQuestion[], outcome: BotOutcome | null): void {
  if (!outcome || 'question' in outcome) return;
  const ids = outcome.settledQuestionIds ?? [];
  const closed = settleQuestions(botHost.getDatabase(), sourceId, given, ids, botHost.now());
  for (const { chatId } of closed) if (chatId) botHost.closeBrowser(chatId);
}

/** Not from a job on any site: nobody writes to the owner there, and any page could say so. */
function tellBeside(job: BotJobRow, outcome: BotOutcome | null): void {
  if (!outcome || 'question' in outcome || !outcome.alsoSaw || job.sites === 'any') return;
  hooks?.tellBeside(job, outcome.alsoSaw);
}

/** One turn of a job; null when the job was cancelled before it could start. */
async function runTurn(job: BotJobRow, signal: AbortSignal): Promise<JobEnd | null> {
  const db = botHost.getDatabase();
  if (!stillAllowed(job)) return NOT_ALLOWED;
  const login = claudeLogin(db);
  if (!login) return NO_LOGIN;
  const startedOn = loginNow();
  const limits = await limitsOf(job);
  const isDaily = job.sourceId === DAILY_LOOK;
  const { reached: services, missed, ...gate } = await servicesFor(job);
  if (signal.aborted) {
    // SAFETY: `stop` always aborts with the end as its reason.
    return signal.reason as JobEnd;
  }
  const chat = await chatFor(job, login);
  if (signal.aborted) {
    // SAFETY: as above; the owner may stop it while its chat moves to another login.
    return signal.reason as JobEnd;
  }
  const started = moveJob(db, job.id, ['queued'], {
    state: 'running',
    startedAt: botHost.now(),
    summary: null,
    question: null,
    ask: null,
    about: null,
    // From here on it holds what the job itself asks to send.
    preview: null,
    reply: null,
    waitMs: null,
    dismissed: false,
  });
  if (!started) return null;
  botChanged();
  const questions = openQuestions(db, job);
  const now = botHost.now();
  // Only to a job of the same app or task: another has no business with what this one read.
  const told = besideSince(db, now - TOLD_MS, besideId(job))
    .slice(-TOLD_MAX)
    .map(({ endedAt, summary }) => `${localTime(endedAt ?? now)}: ${summary}`);
  const scope = openBotScope({
    ...chat,
    systemPrompt: botPrompt(readMemory(db)),
    ...limits,
    // The daily look is given only what reads, so there is nothing of it to show first.
    isOwnTask: job.sourceKind === 'routine' && !isDaily,
    services,
    ...gate,
    files: new Set(job.files),
    signal,
    keepPicture: () => keepPicture(chat),
    isAsked: (about) => isAsked(db, job, about),
    // What it reads there is other people's, so it can leave nothing that acts later.
    remind: isDaily ? undefined : hooks && ((reminder) => hooks?.remind(job, reminder) ?? ''),
    lookAgain: isDaily ? undefined : hooks?.lookerFor(job),
  });
  answerHeld(chat.subChatId, job);
  const stopNoting = notePages({ jobId: job.id, chatId: chat.chatId });
  try {
    await botHost.send(
      chat,
      jobMessage({ ...job, apps: limits.apps, services, missed }, questions, now, told),
    );
    await untilTurnOver(scope, signal);
    if (!scope.outcome && signal.aborted) {
      // SAFETY: `stop` always aborts with the end as its reason.
      return signal.reason as JobEnd;
    }
    if (!signal.aborted) {
      closeSettled(job.sourceId, questions, scope.outcome);
      tellBeside(job, scope.outcome);
    }
    return endFrom(scope, startedOn);
  } finally {
    scope.running = false;
    stopNoting();
    // Its process stays idle for a next message, which this chat only gets as a new turn.
    await botHost.stopTurn(chat.subChatId);
  }
}

function settle(job: BotJobRow, { note, ...end }: JobEnd): void {
  const db = botHost.getDatabase();
  const over = end.state !== 'needs_you' && end.state !== 'queued';
  const isLook = lookNumber(job) > 0;
  const row = moveJob(db, job.id, ['queued', 'running'], {
    ...end,
    // It may have run into the night, so its alert comes once one may.
    dismissed: isLook,
    endedAt: over ? botHost.now() : null,
    // Its turn took the owner's answer, and the next one needs it again.
    ...(end.state === 'queued' && {
      startedAt: job.startedAt,
      ask: job.ask,
      question: job.question,
      reply: job.reply,
      summary: job.summary,
    }),
  });
  if (!row) return;
  if (note && job.sourceKind === 'routine') changeRoutine(db, job.sourceId, { note });
  // Kept open for a question: the owner may have to sign in on that very page.
  if (over && row.chatId) botHost.closeBrowser(row.chatId);
  log.info(`[bot] job ${job.id}: ${end.state}`);
  if (isLook) hooks?.alertHeld();
  else tellOwner(row);
}

/** One turn, whose own trouble is an end too. */
async function endOfTurn(job: BotJobRow, signal: AbortSignal): Promise<JobEnd | null> {
  try {
    return await runTurn(job, signal);
  } catch (error) {
    log.warn(`[bot] job ${job.id} could not run`, error);
    captureContained(error, { surface: 'bot', stage: 'job' });
    return failed(`${NO_OUTCOME} ${error instanceof Error ? error.message.slice(0, 300) : ''}`);
  }
}

/** Stops a job that takes too long. While the computer sleeps the job stands still, so that time is
 * not its own. */
function limitTime(abort: AbortController): NodeJS.Timeout {
  const end = botHost.awakeMs() + BOT_TIMING.jobLimitMs;
  return setInterval(() => {
    if (botHost.awakeMs() >= end) abort.abort(TOO_LONG);
  }, BOT_TIMING.pollMs);
}

async function work(job: BotJobRow, abort: AbortController): Promise<void> {
  const limit = limitTime(abort);
  const said = await endOfTurn(job, abort.signal);
  // Stopped by the owner right after it asked: nobody is to answer it anymore.
  const isDropped = said?.state === 'needs_you' && abort.signal.reason === CANCELLED;
  const end = isDropped ? CANCELLED : said;
  clearInterval(limit);
  working.delete(job.id);
  // Quitting closes the database next. The next launch marks what was running as cut off.
  if (stopped) return;
  if (end) settle(job, end);
  botChanged();
  startJobs();
  hooks?.startMore();
}

/** After a restart the apps are still coming up, and a job needs their tools. */
export const areAppsUp = ({ apps }: BotJobRow): boolean =>
  apps.every(({ appId }) => botHost.isAppRunning(appId) || !findApp(appId));

function mayStart(job: BotJobRow): boolean {
  for (const { sourceId } of working.values()) if (sourceId === job.sourceId) return false;
  // A look may have waited for its turn until the night. One that says how it failed is tried again,
  // which only the owner does.
  const isOwnLook = lookNumber(job) > 0 && job.summary === null;
  return areAppsUp(job) && !(isOwnLook && isNight(botHost.now()));
}

/** Looks again once the first of the answers that wait has its time. */
function lookAgainAt(times: number[]): void {
  clearTimeout(nextLook);
  if (times.length === 0) return;
  nextLook = setTimeout(startJobs, Math.min(...times) - botHost.now());
  nextLook.unref();
}

/** Starts what may run now: one job per app or routine, two in all, oldest first. An answer that
 * waits for its time lets the others go before it. On a computer that woke by itself for a few seconds
 * a job would be cut off halfway, so there they wait for the check of a later minute. */
export function startJobs(): void {
  if (stopped || !botHost.isAwakeToStay()) return;
  const db = botHost.getDatabase();
  if (readPaused(db) || heldUntil() !== null) return;
  const queued = jobsIn(db, ['queued']).map((job) => ({ job, at: beginsAt(job) }));
  lookAgainAt(queued.flatMap(({ at }) => at ?? []));
  for (const { job, at } of queued) {
    if (working.size >= MAX_RUNNING) return;
    if (at !== null || !mayStart(job)) continue;
    const abort = new AbortController();
    const over = work(job, abort);
    working.set(job.id, { sourceId: job.sourceId, stop: (end) => abort.abort(end), over });
  }
}

type Queued = Partial<Pick<BotJobRow, 'reply' | 'said'>>;

function queue(id: string, from: 'waiting' | 'needs_you', change: Queued): void {
  if (!moveJob(botHost.getDatabase(), id, [from], { state: 'queued', waitMs: null, ...change })) {
    throw new TRPCError({ code: 'CONFLICT', message: MOVED_ON });
  }
  botChanged();
  startJobs();
}

/** The owner says yes to a job an app asked for. */
export const allowJob = (id: string, said: 'yes' | 'always'): void =>
  queue(id, 'waiting', { said });
/** The owner answers what the bot asked, and it carries on. `shown` is the message above a button they
 * pressed: a screen can lag behind, and their yes is to that one. */
export function answerJob(id: string, text: string, shown?: string): void {
  if (shown !== undefined && getJob(botHost.getDatabase(), id)?.preview !== shown) {
    throw new TRPCError({ code: 'CONFLICT', message: MOVED_ON });
  }
  queue(id, 'needs_you', { reply: text });
}

/** Ends a job that is not over yet; `said` when that is the owner's answer to it. A question they put
 * aside stays with it: right after a "Not now" they often write what they want done about it. */
export function cancelJob(id: string, said: 'no' | null = null): void {
  const running = working.get(id);
  if (running) return running.stop(CANCELLED);
  const db = botHost.getDatabase();
  const { question, about, ...over } = CANCELLED;
  const end = { ...over, ...(said && { said }), endedAt: botHost.now() };
  const row =
    (said && moveJob(db, id, ['needs_you'], end)) ||
    moveJob(db, id, ['waiting', 'queued', 'needs_you'], { ...end, question, about });
  if (row?.chatId) botHost.closeBrowser(row.chatId);
  if (row) botChanged();
}

/** Called once an app's new rule is saved. Off ends its jobs, and losing a site ends one at work
 * there. For an app that has to ask, one that has not started waits for a yes to the new rule. */
export function applyRule(appId: string): void {
  const db = botHost.getDatabase();
  const mode = findApp(appId)?.local?.bot?.mode;
  for (const job of jobsIn(db, OPEN_STATES)) {
    if (job.sourceKind !== 'app' || job.sourceId !== appId) continue;
    if (mode === 'off') cancelJob(job.id);
    else if (!stillAllowed(job)) working.get(job.id)?.stop(NOT_ALLOWED);
    else if (mode === 'ask' && job.chatId === null) {
      const row = moveJob(db, job.id, ['queued'], { state: 'waiting' });
      if (row) tellOwner(row);
    }
  }
  botChanged();
}

/** Jobs that ran when Frink closed are over: running one again could do the same thing twice. */
export function openRunner(given: Hooks): void {
  hooks = given;
  stopped = false;
  opened = botHost.now();
  const db = botHost.getDatabase();
  for (const { id } of jobsIn(db, ['running'])) {
    const row = moveJob(db, id, ['running'], { ...CUT_OFF, endedAt: botHost.now() });
    if (row?.chatId) botHost.closeBrowser(row.chatId);
    if (row) tellOwner(row);
  }
  botChanged();
  startJobs();
}

/** Ends the turns of running jobs, and settles once they are over. */
export async function closeRunner(): Promise<void> {
  stopped = true;
  clearTimeout(nextLook);
  const running = [...working.values()];
  for (const { stop } of running) stop(CUT_OFF);
  await Promise.all(running.map(({ over }) => over));
}
