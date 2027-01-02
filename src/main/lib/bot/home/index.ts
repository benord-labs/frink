import { eq } from 'drizzle-orm';
import type {
  BotAlways,
  BotHome,
  BotLive,
  BotProfile,
  BotStatus,
  BotSummary,
} from '../../../../shared/types/bot';
import { installedApps } from '../../apps/installed';
import { clip, openingLine } from '../../brief/asks';
import { isPast, noteSeen, pointOf, readPoints } from '../../brief/read-points';
import {
  type NewestReply,
  newestReplies,
  readTranscriptMessage,
} from '../../db/repos/sub-chat-messages';
import { subChats } from '../../db/schema';
import { botHost } from '../host';
import { lastReadAt } from '../read';
import { readReplyTimes } from '../replies';
import { asksToSend } from '../sends/setting';
import { comingUp } from '../routines';
import { botChanged, onBotChanged, startJobs } from '../runner';
import {
  type BotChat,
  type BotJobRow,
  isNews,
  jobsIn,
  noteJobsSeen,
  noteOwnerWrote,
  readMemory,
  readPaused,
  savePaused,
  shownJobs,
} from '../store';
import { PROOF } from '../tools';
import { askKey, pendingJobs as jobsAsking, rulesFor } from './answers';
import { sitesKeptOff } from './avoid';
import { isFromOwner, noteShown, saidSince, wasShown } from './consent';
import { dropGivenNow, limitForTurn, startGiven, stopGiven, takeGiven } from './given';
import { homeHost } from './host';
import { dropOwnAsks, isOwnAsk } from './own';
import { setHomeTools } from './registry';
import { readShownAbove } from './shown';
import { startOfChat, withChanges } from './start';
import {
  openHome,
  readAskedAt,
  readHome,
  readProfile,
  readSeenAt,
  saveAskedAt,
  saveProfile,
  saveSeenAt,
} from './store';
import { readItems } from './timeline';
import { callHomeTool, HOME_TOOLS } from './tools';

const LINE_MAX = 140;

let stopWatching: (() => void)[] = [];

/** The ask that stands on the message box. */
let onTop: string | undefined;

const noteAsk = (job: BotJobRow): void => noteShown(askKey(job));

/** An ask that waits behind another shows none of its words. Once another one comes up on the message
 * box, what the owner wrote before is no yes to a message or to work. A plain question only needs words. */
function noteTop(): void {
  const asks = jobsAsking();
  const key = asks.length > 0 ? askKey(asks[0]) : undefined;
  if (key === onTop) return;
  onTop = key;
  for (const each of asks) {
    // The bot's own came with all its words, so what the owner wrote right after it still counts.
    const isAnswered = isOwnAsk(each) && saidSince(askKey(each)).length <= 1;
    if (!isAnswered && (each.preview || each.ask !== 'question')) noteAsk(each);
  }
}

/** Notes what is put to the owner as it appears, so a reply after it can be told from one before. */
function noteAsks(): boolean {
  const news = jobsAsking().filter((job) => !wasShown(askKey(job)));
  for (const job of news) noteAsk(job);
  noteTop();
  return news.length > 0;
}

/** Anything the owner writes wakes it, before the reply, so a sleep asked for in it still holds. */
function wake(): void {
  const db = botHost.getDatabase();
  if (!readPaused(db)) return;
  savePaused(db, false);
  botChanged();
  startJobs();
  startOnGiven();
}

function giveTools(home: BotChat): void {
  const { subChatId } = home;
  setHomeTools({
    subChatId,
    heard: (message) => {
      if (!isFromOwner(message)) return;
      noteOwnerWrote(botHost.getDatabase(), botHost.now());
      wake();
    },
    prompt: startOfChat,
    shownAbove: (isNewSession, isLimited) => withChanges(readShownAbove(isNewSession, isLimited)),
    limit: () => limitForTurn(home),
    tools: HOME_TOOLS,
    call: callHomeTool,
  });
}

/** Begins on what the owner gave the bot in their apps, if any of it waits. */
export function startOnGiven(): void {
  startGiven(() => {
    const home = openHome(botHost.getDatabase());
    giveTools(home);
    return home;
  });
}

/** The owner gave the bot something to do in an app, which told it as news. */
export function handOver(news: BotJobRow): void {
  takeGiven(news);
  startOnGiven();
}

/** With Frink: the chat gets its tools back, and new asks are noted from here on. */
export function startHome(): void {
  const home = readHome(botHost.getDatabase());
  if (home) giveTools(home);
  dropOwnAsks();
  noteAsks();
  if (stopWatching.length > 0) return;
  stopWatching = [
    onBotChanged(() => {
      if (noteAsks()) saveAskedAt(botHost.getDatabase(), botHost.now());
    }),
    homeHost.onStop(({ subChatId }) => {
      if (readHome(botHost.getDatabase())?.subChatId === subChatId) dropGivenNow();
    }),
  ];
}

export function stopHome(): void {
  for (const stop of stopWatching) stop();
  stopWatching = [];
  stopGiven();
}

/** `isOwn`: the owner wrote it, not Frink to wake the chat. */
type Reply = NewestReply & { at: number; isOwn: boolean };

function newestReply(home: BotChat | null): Reply | null {
  if (!home) return null;
  const db = botHost.getDatabase();
  const reply = newestReplies(db, [home.subChatId]).get(home.subChatId);
  if (!reply) return null;
  const row = db.select().from(subChats).where(eq(subChats.id, home.subChatId)).get();
  const message =
    reply.role === 'user' && readTranscriptMessage(db, home.subChatId, reply.messageId);
  const isOwn = message ? isFromOwner(message) : false;
  return { ...reply, isOwn, at: row?.updatedAt?.getTime() ?? 0 };
}

const askLine = ({ state, sourceName, title, question }: BotJobRow): string =>
  state === 'waiting' ? `${sourceName} asks: ${title}` : (question ?? title);

const replyLine = ({ isOwn, text }: Reply): string =>
  isOwn ? `You: ${openingLine(text)}` : openingLine(text);

/** What came of a job, or what an app told. */
function endLine(job: BotJobRow): string {
  const line = openingLine(job.summary?.split(PROOF)[0] ?? job.title);
  return isNews(job) ? `${job.sourceName}: ${line}` : line;
}

/** What it does now, else the newest thing said or done. */
function lineOf(home: BotChat | null, reply: Reply | null, ended?: BotJobRow): string | null {
  const [running] = jobsIn(botHost.getDatabase(), ['running']);
  if (running)
    return readPaused(botHost.getDatabase()) ? `Finishing: ${running.title}` : running.title;
  if (home && botHost.isTurnRunning(home.subChatId)) return homeHost.doing(home) ?? 'Thinking';
  if (ended && (ended.endedAt ?? 0) > (reply?.at ?? 0)) return endLine(ended);
  return reply && replyLine(reply);
}

/** Asleep shows over all but the reply it is writing: a question or a job that runs on is in `lastLine`. */
function statusOf(home: BotChat | null, needsYou: boolean): BotStatus {
  const db = botHost.getDatabase();
  const isTalking = home !== null && botHost.isTurnRunning(home.subChatId);
  if (readPaused(db) && !isTalking) return 'asleep';
  if (needsYou) return 'needs_you';
  return isTalking || jobsIn(db, ['running']).length > 0 ? 'working' : 'idle';
}

/** Whether something ended, needs the owner or was said since they last looked. */
function hasNews(home: BotChat | null, reply: Reply | null, ended?: BotJobRow): boolean {
  const db = botHost.getDatabase();
  if (Math.max(readAskedAt(db), ended?.endedAt ?? 0) > readSeenAt(db)) return true;
  if (!home || reply?.role !== 'assistant' || botHost.isTurnRunning(home.subChatId)) return false;
  return isPast(readPoints()[home.subChatId], pointOf(home.subChatId, reply));
}

/** The bot's row in the sidebar. Reading it makes nothing: the chat is made once it is opened. */
export async function readSummary(): Promise<BotSummary> {
  const db = botHost.getDatabase();
  const home = readHome(db);
  const reply = newestReply(home);
  const asking = jobsAsking().at(0);
  const ended = shownJobs(db)
    .filter(({ state }) => state === 'done' || state === 'failed')
    .sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0))
    .at(0);
  const needsYou = asking !== undefined || (!!home && homeHost.isAsking(home.subChatId));
  const line = asking ? askLine(asking) : lineOf(home, reply, ended);
  return {
    profile: readProfile(db),
    status: statusOf(home, needsYou),
    needsYou,
    lastLine: line === null ? null : clip(line, LINE_MAX),
    unread: hasNews(home, reply, ended),
  };
}

/** What it does on a page for the reply it is writing; null while it uses none. */
async function liveReply(home: BotChat): Promise<BotLive | null> {
  if (!botHost.isTurnRunning(home.subChatId) || !homeHost.isBrowsing(home)) return null;
  const doing = homeHost.doing(home) ?? 'Thinking';
  return { doing, picture: await homeHost.look(home) };
}

/** What apps may do without a yes each time: the jobs they always may, and the pages they read. */
const alwaysAllowed = (): BotAlways[] =>
  installedApps().flatMap(({ id: appId, name, local }) => {
    const { mode = 'off', reads } = local?.bot ?? {};
    if (!local?.bot || mode === 'off' || (mode === 'ask' && !reads)) return [];
    const row = { appId, name, ...rulesFor(appId, local.bot).shown };
    if (!reads) return [row];
    return [{ ...row, reads, lastReadAt: lastReadAt(appId), onlyReads: mode === 'ask' }];
  });

/** The bot's chat, made on first open, with its background work to weave in. */
export async function readBotHome(): Promise<BotHome> {
  const { needsLogin, ...home } = openHome(botHost.getDatabase());
  giveTools(home);
  const [summary, items, live] = await Promise.all([readSummary(), readItems(), liveReply(home)]);
  const instructions = readMemory(botHost.getDatabase());
  const settings = {
    instructions,
    staysOff: sitesKeptOff(),
    replyTimes: readReplyTimes(),
    asksToSend: asksToSend(botHost.getDatabase()),
    always: alwaysAllowed(),
  };
  return { ...summary, ...home, needsLogin, live, ...settings, items, tasks: comingUp() };
}

/** The owner has the bot's chat in front of them. */
export function markSeen(): void {
  const db = botHost.getDatabase();
  const now = botHost.now();
  noteJobsSeen(db, readSeenAt(db), now);
  saveSeenAt(db, now);
  const home = readHome(db);
  if (home) noteSeen(home.subChatId);
  botChanged();
}

export function setProfile(change: Partial<BotProfile>): void {
  saveProfile(botHost.getDatabase(), change);
  botChanged();
}
