import { setTimeout as sleep } from 'node:timers/promises';
import log from 'electron-log';
import type { BotJobState } from '../../../shared/types/bot';
import { Listeners } from '../../../shared/utils/listeners';
import { findApp } from '../apps/installed';
import { captureContained } from '../sentry';
import { botHost } from './host';
import { botPrompt, jobMessage } from './prompt';
import { type BotOutcome, type BotScope, openBotScope } from './scope';
import {
  type BotJobRow,
  claudeLogin,
  createJobChat,
  jobsIn,
  moveJob,
  readMemory,
  readPaused,
} from './store';

const MAX_RUNNING = 2;

/** Injection seam for tests; production keeps the defaults. */
export const BOT_TIMING = {
  jobLimitMs: 20 * 60_000,
  /** How long the agent may keep talking once it has ended its job. */
  lingerMs: 30_000,
  pollMs: 250,
};

/** How one turn of a job ended. */
type JobEnd = Pick<BotJobRow, 'summary' | 'question' | 'ask' | 'nothingNew'> & {
  state: Extract<BotJobState, 'done' | 'failed' | 'cancelled' | 'needs_you'>;
};

const NOTHING_SAID = { summary: null, question: null, ask: null, nothingNew: false };
const failed = (summary: string): JobEnd => ({ ...NOTHING_SAID, state: 'failed', summary });
const TOO_LONG = failed('It ran for 20 minutes without finishing, so Frink stopped it.');
const CANCELLED: JobEnd = { ...NOTHING_SAID, state: 'cancelled' };
const NO_LOGIN = failed('The bot needs a Claude login. Add one in Settings, then ask again.');
const NOT_ALLOWED = failed('The app may no longer use the bot on these sites.');
const NO_OUTCOME = 'The bot stopped before it finished.';
const CUT_OFF = failed(
  'Frink closed while this was running. Check the site before you ask for it again.',
);

type Working = { sourceId: string; stop: (end: JobEnd) => void; over: Promise<void> };

const working = new Map<string, Working>();
const listeners = new Listeners();
let stopped = true;

/** Runs after any change to what the bot's page shows; returns the unsubscribe. */
export function onBotChanged(listener: () => void): () => void {
  return listeners.subscribe(listener);
}

export function botChanged(): void {
  for (const listener of listeners) listener();
  botHost.briefChanged();
}

/** Tells the owner outside Frink, by the name of who asked and the job. */
export function tellOwner({ sourceName, title, state }: BotJobRow): void {
  if (state === 'waiting') botHost.notify(sourceName, `Asks the bot to: ${title}`);
  if (state === 'needs_you') botHost.notify(sourceName, `The bot needs you: ${title}`);
  if (state === 'failed') botHost.notify(sourceName, `The bot couldn't finish: ${title}`);
}

function endFrom(outcome: BotOutcome | null, subChatId: string): JobEnd {
  if (outcome === null) {
    const why = botHost.turnError(subChatId);
    return failed(why ? `${NO_OUTCOME} ${why.slice(0, 300)}` : NO_OUTCOME);
  }
  if ('question' in outcome) {
    return { ...NOTHING_SAID, ...outcome, state: 'needs_you' };
  }
  const { ok, summary, nothingNew } = outcome;
  return { ...NOTHING_SAID, state: ok ? 'done' : 'failed', summary, nothingNew };
}

/** The owner may have changed the app's sites, or turned it off, since the job was asked for. */
function stillAllowed({ sourceKind, sourceId, sites }: BotJobRow): boolean {
  if (sourceKind === 'routine') return true;
  const rule = findApp(sourceId)?.local?.bot;
  return !!rule && rule.mode !== 'off' && sites.every((site) => rule.sites.includes(site));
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
}

/** One turn of a job; null when the job was cancelled before it could start. */
async function runTurn(job: BotJobRow, signal: AbortSignal): Promise<JobEnd | null> {
  const db = botHost.getDatabase();
  if (!stillAllowed(job)) return NOT_ALLOWED;
  const login = claudeLogin(db);
  if (!login) return NO_LOGIN;
  const { chatId, subChatId } = job;
  const chat = chatId && subChatId ? { chatId, subChatId } : createJobChat(db, job, login);
  const started = moveJob(db, job.id, ['queued'], {
    state: 'running',
    startedAt: botHost.now(),
    question: null,
    ask: null,
    reply: null,
    dismissed: false,
  });
  if (!started) return null;
  botChanged();
  const scope = openBotScope({
    ...chat,
    systemPrompt: botPrompt(readMemory(db)),
    apps: job.apps,
    sites: new Set(job.sites),
    files: new Set(job.files),
    signal,
  });
  try {
    await botHost.send(chat, jobMessage(job));
    await untilTurnOver(scope, signal);
    if (!scope.outcome && signal.aborted) {
      // SAFETY: `stop` is the only thing that aborts, and always with the end as its reason.
      return signal.reason as JobEnd;
    }
    return endFrom(scope.outcome, chat.subChatId);
  } finally {
    scope.running = false;
    // Its process stays idle for a next message, which this chat only gets as a new turn.
    await botHost.stopTurn(chat.subChatId);
  }
}

function settle(job: BotJobRow, end: JobEnd): void {
  const over = end.state !== 'needs_you';
  const row = moveJob(botHost.getDatabase(), job.id, ['queued', 'running'], {
    ...end,
    endedAt: over ? botHost.now() : null,
  });
  if (!row) return;
  // Kept open for a question: the owner may have to sign in on that very page.
  if (over && row.chatId) botHost.closeBrowser(row.chatId);
  log.info(`[bot] job ${job.id}: ${end.state}`);
  tellOwner(row);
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

async function work(job: BotJobRow, abort: AbortController): Promise<void> {
  const limit = setTimeout(() => abort.abort(TOO_LONG), BOT_TIMING.jobLimitMs);
  const end = await endOfTurn(job, abort.signal);
  clearTimeout(limit);
  working.delete(job.id);
  // Quitting closes the database next. The next launch marks what was running as cut off.
  if (stopped) return;
  if (end) settle(job, end);
  botChanged();
  startJobs();
}

function mayStart(job: BotJobRow): boolean {
  for (const { sourceId } of working.values()) if (sourceId === job.sourceId) return false;
  // After a restart the apps are still coming up, and the job needs their tools.
  return job.apps.every(({ appId }) => botHost.isAppRunning(appId) || !findApp(appId));
}

/** Starts what may run now: one job per app or routine, two in all, oldest first. */
export function startJobs(): void {
  if (stopped) return;
  const db = botHost.getDatabase();
  if (readPaused(db)) return;
  for (const job of jobsIn(db, ['queued'])) {
    if (working.size >= MAX_RUNNING) return;
    if (!mayStart(job)) continue;
    const abort = new AbortController();
    const over = work(job, abort);
    working.set(job.id, { sourceId: job.sourceId, stop: (end) => abort.abort(end), over });
  }
}

/** Ends a job that is not over yet. */
export function cancelJob(id: string): void {
  const running = working.get(id);
  if (running) return running.stop(CANCELLED);
  const row = moveJob(botHost.getDatabase(), id, ['waiting', 'queued', 'needs_you'], {
    ...CANCELLED,
    endedAt: botHost.now(),
  });
  if (row?.chatId) botHost.closeBrowser(row.chatId);
  if (row) botChanged();
}

/** Jobs that ran when Frink closed are over: running one again could do the same thing twice. */
export function openRunner(): void {
  stopped = false;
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
  const running = [...working.values()];
  for (const { stop } of running) stop(CUT_OFF);
  await Promise.all(running.map(({ over }) => over));
}
