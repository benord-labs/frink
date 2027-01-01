import { TRPCError } from '@trpc/server';
import log from 'electron-log';
import type { BotReplyTimes } from '../../../shared/lib/bot/replies';
import { BOT_MEMORY_MAX } from '../../../shared/types/bot';
import type { BriefRow } from '../../../shared/types/brief';
import { setAppsBot } from '../apps/host';
import { findApp } from '../apps/installed';
import { onAppsChanged } from '../apps/runner';
import { captureContained } from '../sentry';
import {
  type LiveChatEvent,
  onLiveChatEvent,
  OWNER_WROTE,
  TURN_SENT,
  TURN_STEERED,
  WAIT_OVER,
} from '../socket/streaming/live-stream/events';
import { alertHeld, lookerFor, remindFromJob, tellBeside } from './follow-ups';
import { startHome, startOnGiven, stopHome } from './home';
import { isOnlyYes, typed } from './home/consent';
import { renewStart } from './home/start';
import { readProfile } from './home/store';
import { botHost } from './host';
import { dropOldPages } from './pages';
import { dropReads, endReads } from './read';
import { saveReplyTimes } from './replies';
import { checkRoutines, dropUntold, startOnNews } from './routines';
import { applyRule, botChanged, cancelJob, closeRunner, openRunner, startJobs } from './runner';
import { botScope } from './scope';
import { reopenSends, stopWaitingFor, takeBackYeses, wordsRead } from './sends';
import { noteOther, noteSteered, noteSteering, noteYes, typedAt } from './sends/moments';
import { saveAsksToSend } from './sends/setting';
import { type BotServer, startBotServer } from './server';
import {
  type BotJobRow,
  dismissJob,
  jobsForBrief,
  jobsIn,
  OPEN_STATES,
  readMemory,
  readPaused,
  renewRoutines,
  saveMemory,
  savePaused,
} from './store';

export { deleteRoutine } from './routines';
export { readTrails } from './pages';
export { retryJob } from './requests';
export { cancelJob } from './runner';
export { answerAsk as answerJob, decide } from './home/answers';
export { readCustomize } from './home/customize';
export { readFiles } from './home/files';
export { markSeen, readBotHome, readSummary, setProfile } from './home';
export { watchBot } from './home/watch';

const CHECK_MS = 60_000;
const DAY_MS = 86_400_000;
const BRIEF_KEY = 'bot:';

let server: Promise<BotServer> | null = null;
let stopWaking: (() => void) | null = null;

/** The address given to the apps Frink runs; null when it could not be opened, or while Frink quits. */
async function botUrl(): Promise<string | null> {
  if (!stopWaking) return null;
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

/** An app that was removed asks for nothing and tells nothing anymore, one that stopped reads no page,
 * and one that came up may have jobs waiting. */
function onApps(): void {
  for (const job of jobsIn(botHost.getDatabase(), OPEN_STATES)) {
    if (job.sourceKind === 'app' && !findApp(job.sourceId)) cancelJob(job.id);
  }
  dropUntold();
  dropReads();
  startJobs();
  botChanged();
}

/** Node keeps the time zone it started with, also once a laptop is taken to another. Deleting TZ,
 * even where there is none, has it ask the computer again. One set on purpose stays. */
function noteTimeZone(): void {
  if (process.env.TZ === undefined) delete process.env.TZ;
}

const HAS_WORDS = new Set([TURN_SENT, OWNER_WROTE]);

/** Each message counts once, from the moment the owner typed it: also while the chat is busy and it
 * waits in the queue. Only a yes that was read there counts as one. */
function onWords(subChatId: string, words: string, id: string | undefined, isRead: boolean): void {
  const at = typedAt(id);
  const isQueued = !isRead && id !== undefined;
  takeBackYeses(subChatId, { wrote: words, at, isUnread: isQueued });
  if (!isOnlyYes(words)) noteOther(subChatId, at);
  else if (isRead) noteYes(subChatId, at);
  else if (!isQueued) noteSteering(subChatId, at);
  if (isRead) wordsRead(subChatId, at);
}

/** The owner wrote in some chat, or what they wrote there got further. */
function onWritten({ channel, subChatId, wrote, id }: LiveChatEvent): void {
  if (!subChatId) return;
  if (channel === WAIT_OVER) return stopWaitingFor(subChatId, typedAt(id));
  if (channel === TURN_STEERED) return noteSteered(subChatId);
  // Nobody writes in the chat of a job: what is sent there is Frink's. Nor does every turn start with
  // words of the owner.
  if (!HAS_WORDS.has(channel) || wrote === undefined || botScope(subChatId)) return;
  try {
    onWords(subChatId, typed(wrote), id, channel === TURN_SENT);
  } catch (error) {
    log.warn('[bot] could not take back a yes', error);
    captureContained(error, { surface: 'bot', stage: 'a yes that was taken back' });
  }
}

function check(): void {
  try {
    dropOldPages();
    checkRoutines();
    alertHeld();
    // The timer for an answer that waits stands still while the computer sleeps.
    startJobs();
    if (botHost.isAwakeToStay()) startOnGiven();
  } catch (error) {
    log.warn('[bot] routines were not checked', error);
    captureContained(error, { surface: 'bot', stage: 'routines' });
  }
}

/** Starts the bot with Frink: its address, what was left waiting, and the check for routines. */
export async function startBot(): Promise<void> {
  if (stopWaking) return;
  const unsubscribe = onAppsChanged(onApps);
  const stopHearing = onLiveChatEvent(onWritten);
  const stopWatchingSleep = botHost.onSleep(() => endReads('The computer went to sleep.'));
  let checkedAt = botHost.now();
  let timer: NodeJS.Timeout;
  // Times are set to the minute, so it looks as each minute begins.
  const checkNextMinute = (): void => {
    timer = setTimeout(
      () => {
        const slept = botHost.now() - checkedAt > 2 * CHECK_MS;
        checkedAt = botHost.now();
        noteTimeZone();
        // Right after the computer wakes its network may be missing, so what is due waits a minute.
        if (!slept) check();
        checkNextMinute();
      },
      CHECK_MS - (botHost.now() % CHECK_MS),
    );
    timer.unref();
  };
  checkNextMinute();
  stopWaking = () => {
    clearTimeout(timer);
    unsubscribe();
    stopHearing();
    stopWatchingSleep();
  };
  renewRoutines(botHost.getDatabase());
  // Frink may have closed right after the owner turned some news off.
  dropUntold();
  openRunner({ startMore: startOnNews, remind: remindFromJob, lookerFor, tellBeside, alertHeld });
  startHome();
  reopenSends(botHost.getDatabase());
  check();
  await botUrl();
}

/** Frink is quitting: takes no more jobs and ends the running ones. */
export async function stopBot(): Promise<void> {
  stopWaking?.();
  stopWaking = null;
  endReads('Frink is quitting.');
  stopHome();
  const open = server;
  server = null;
  (await open?.catch(() => null))?.close();
  await closeRunner();
}

setAppsBot({ start: startBot, stop: stopBot, url: botUrl, applyRule });

/** Asleep, it starts nothing new and only tells what it was asked to; a job that runs goes on. */
export function setPaused(paused: boolean): void {
  const db = botHost.getDatabase();
  if (readPaused(db) === paused) return;
  savePaused(db, paused);
  botChanged();
  startJobs();
  check();
}

/** When it answers people from here on; an answer that waits follows the new quiet hours. */
export function setReplyTimes(times: BotReplyTimes): void {
  saveReplyTimes(times);
  botChanged();
  startJobs();
}

/** Whether the owner sees each message before it goes. */
export function setAsksToSend(on: boolean): void {
  saveAsksToSend(botHost.getDatabase(), on);
  botChanged();
}

/** Saves the owner's edit of the instructions they were shown. Lines the bot added or dropped
 * meanwhile stay so; returns what is kept. */
export function setMemory(edited: string, shown: string): string {
  const db = botHost.getDatabase();
  const stored = readMemory(db);
  const [now, before, next] = [stored, shown, edited].map((text) => text.split('\n'));
  const dropped = new Set(before.filter((line) => !now.includes(line)));
  const added = now.filter((line) => line && !before.includes(line) && !next.includes(line));
  const merged = [...next.filter((line) => !line || !dropped.has(line)), ...added].join('\n');
  const text = stored === shown ? edited : merged;
  if (text.length > BOT_MEMORY_MAX) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'Keep it under 4,000 characters.' });
  }
  saveMemory(db, text);
  renewStart();
  botChanged();
  return text;
}

function briefText({ state, title, question, summary }: BotJobRow, name: string) {
  if (state === 'waiting') return { title: `Asks ${name} to: ${title}`, why: null };
  if (state === 'needs_you') return { title: question ?? `${name} needs you`, why: title };
  return { title: `${name} couldn’t finish: ${title}`, why: summary };
}

/** Jobs that need the owner, or failed in the last day, as the brief lists them. */
export function botBriefRows(): BriefRow[] {
  const db = botHost.getDatabase();
  const { name } = readProfile(db);
  return jobsForBrief(db, botHost.now() - DAY_MS).map((job) => ({
    key: BRIEF_KEY + job.id,
    kind: 'review',
    chatId: null,
    subChatId: null,
    chat: job.sourceName,
    project: null,
    ...briefText(job, name),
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
