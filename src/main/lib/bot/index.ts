import { TRPCError } from '@trpc/server';
import log from 'electron-log';
import { BOT_MEMORY_MAX, type BotMode, type BotState } from '../../../shared/types/bot';
import type { BriefRow } from '../../../shared/types/brief';
import { setAppBotMode } from '../apps';
import { setAppsBot } from '../apps/host';
import { findApp, installedApps } from '../apps/installed';
import { onAppsChanged } from '../apps/runner';
import { captureContained } from '../sentry';
import { botHost } from './host';
import { checkRoutines, listRoutines } from './routines';
import { botChanged, cancelJob, closeRunner, openRunner, startJobs } from './runner';
import { type BotServer, startBotServer } from './server';
import {
  type BotJobRow,
  dismissJob,
  jobsForBrief,
  jobsIn,
  moveJob,
  newestJobs,
  OPEN_STATES,
  readMemory,
  readPaused,
  saveMemory,
  savePaused,
  toJob,
} from './store';

export { deleteRoutine, runRoutine, saveRoutine } from './routines';
export { cancelJob, onBotChanged } from './runner';

const CHECK_MS = 60_000;
const DAY_MS = 86_400_000;
const BRIEF_KEY = 'bot:';

const conflict = (message: string) => new TRPCError({ code: 'CONFLICT', message });

let server: Promise<BotServer> | null = null;
let stopWaking: (() => void) | null = null;

/** The address given to the apps Frink runs; null when it could not be opened. */
async function botUrl(): Promise<string | null> {
  server ??= startBotServer();
  try {
    return (await server).url;
  } catch (error) {
    log.warn('[bot] no address for apps', error);
    captureContained(error, { surface: 'bot', stage: 'address' });
    server = null;
    return null;
  }
}

/** An app that was removed asks for nothing anymore, and one that came up may have jobs waiting. */
function onApps(): void {
  for (const job of jobsIn(botHost.getDatabase(), OPEN_STATES)) {
    if (job.sourceKind === 'app' && !findApp(job.sourceId)) cancelJob(job.id);
  }
  startJobs();
  botChanged();
}

function check(): void {
  try {
    checkRoutines();
  } catch (error) {
    log.warn('[bot] routines were not checked', error);
    captureContained(error, { surface: 'bot', stage: 'routines' });
  }
}

/** Starts the bot with Frink: its address, what was left waiting, and the check for routines. */
export async function startBot(): Promise<void> {
  if (stopWaking) return;
  const unsubscribe = onAppsChanged(onApps);
  let checkedAt = botHost.now();
  const timer = setInterval(() => {
    const slept = botHost.now() - checkedAt > 2 * CHECK_MS;
    checkedAt = botHost.now();
    // Right after the computer wakes its network may be missing, so what is due waits a minute.
    if (!slept) check();
  }, CHECK_MS);
  timer.unref();
  stopWaking = () => {
    clearInterval(timer);
    unsubscribe();
  };
  openRunner();
  check();
  await botUrl();
}

/** Frink is quitting: takes no more jobs and ends the running ones. */
export async function stopBot(): Promise<void> {
  stopWaking?.();
  stopWaking = null;
  const open = server;
  server = null;
  (await open?.catch(() => null))?.close();
  await closeRunner();
}

setAppsBot({ start: startBot, stop: stopBot, url: botUrl });

export function readState(): BotState {
  const db = botHost.getDatabase();
  return {
    paused: readPaused(db),
    memory: readMemory(db),
    jobs: newestJobs(db).map(toJob),
    routines: listRoutines(),
    apps: installedApps().flatMap(({ id, name, local }) =>
      local?.bot ? [{ appId: id, name, ...local.bot }] : [],
    ),
  };
}

/** Paused, nothing new starts; a job that is running goes on. */
export function setPaused(paused: boolean): void {
  savePaused(botHost.getDatabase(), paused);
  botChanged();
  startJobs();
  check();
}

export function setMemory(text: string): void {
  if (text.length > BOT_MEMORY_MAX) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'Keep it under 4,000 characters.' });
  }
  saveMemory(botHost.getDatabase(), text);
  botChanged();
}

export async function setAppMode(appId: string, mode: BotMode): Promise<void> {
  await setAppBotMode(appId, mode);
  if (mode === 'off') {
    for (const job of jobsIn(botHost.getDatabase(), OPEN_STATES)) {
      if (job.sourceKind === 'app' && job.sourceId === appId) cancelJob(job.id);
    }
  }
  botChanged();
}

function queue(id: string, from: 'waiting' | 'needs_you', reply: string | null): void {
  if (!moveJob(botHost.getDatabase(), id, [from], { state: 'queued', reply })) {
    throw conflict('That job has moved on. Look at it again.');
  }
  botChanged();
  startJobs();
}

/** The owner says yes to a job an app asked for. */
export const allowJob = (id: string): void => queue(id, 'waiting', null);
/** The owner answers what the bot asked, and it carries on. */
export const answerJob = (id: string, text: string): void => queue(id, 'needs_you', text);

function briefText({ state, title, question, summary }: BotJobRow) {
  if (state === 'waiting') return { title: `Asks the bot to: ${title}`, why: null };
  if (state === 'needs_you') return { title: question ?? 'The bot needs you', why: title };
  return { title: `The bot couldn't finish: ${title}`, why: summary };
}

/** Jobs that need the owner, or failed in the last day, as the brief lists them. */
export function botBriefRows(): BriefRow[] {
  return jobsForBrief(botHost.getDatabase(), botHost.now() - DAY_MS).map((job) => ({
    key: BRIEF_KEY + job.id,
    kind: 'review',
    chatId: null,
    subChatId: null,
    chat: job.sourceName,
    project: null,
    ...briefText(job),
    options: [],
    since: job.endedAt ?? job.startedAt ?? job.createdAt,
    reply: null,
    target: { view: 'bot' },
  }));
}

/** "Not needed" on one of those rows; false for a row that is not the bot's. */
export function dismissBotRow(rowKey: string): boolean {
  if (!rowKey.startsWith(BRIEF_KEY)) return false;
  dismissJob(botHost.getDatabase(), rowKey.slice(BRIEF_KEY.length));
  return true;
}
