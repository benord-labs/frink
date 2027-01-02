import { TRPCError } from '@trpc/server';
import { withWords } from '../../../../../shared/lib/bot/queue';
import type { BotItem, BotTask } from '../../../../../shared/types/bot';
import type { MobileRequest } from '../../../../../shared/types/remote/mobile';
import type {
  MobileBot,
  MobileBotHome,
  MobileBotItem,
  MobileBotResponses,
  MobileBotTask,
} from '../../../../../shared/types/remote/mobile-bot';
import {
  answerJob,
  cancelJob,
  decide,
  deleteRoutine,
  markSeen,
  readBotHome,
  readSummary,
  retryJob,
  setPaused,
  setAsksToSend,
  setReplyTimes,
} from '../../../bot';
import { serveBotPicture } from '../../../bot/home/files';
import { readHome, readSeenAt } from '../../../bot/home/store';
import { readItems } from '../../../bot/home/timeline';
import { botHost } from '../../../bot/host';
import { isTold } from '../../../bot/runner';
import { shownJobs } from '../../../bot/store';
import { getDatabase } from '../../../db';
import { MobileApiError } from '../errors';
import { pictureForPhone } from '../pictures/for-phone';

let seenAt = 0;
/** When a phone last had the bot's chat in front of somebody. */
export const seenOnPhoneAt = (): number => seenAt;

type BotRequest = Extract<MobileRequest, { type: keyof MobileBotResponses }>;

/** The bot's row on the phone. Reading it makes nothing, as in the sidebar. */
export async function readMobileBot(): Promise<MobileBot> {
  const home = readHome(getDatabase());
  return { ...(await readSummary()), chatId: home?.chatId ?? null };
}

function toMobileItem({
  app,
  picture,
  photos,
  live,
  subChatId: _subChatId,
  preview,
  question,
  ...item
}: BotItem): MobileBotItem {
  return {
    ...item,
    app: app && { id: app.id, name: app.name },
    question: withWords({ question, preview }),
    // Read again every few seconds, so it leaves out words that are only shown while it asks.
    preview: item.state === 'waiting' || item.state === 'needs_you' ? preview : null,
    hasPicture: picture !== null,
    ...(photos && { photoCount: photos.length }),
    doing: live?.doing ?? null,
  };
}

const toMobileTask = ({ id, title, whenSays, nextAt, when, isOwn }: BotTask): MobileBotTask => ({
  id,
  title,
  whenSays,
  nextAt,
  isOwn,
  isWatching: when.kind === 'every',
});

/** The newest that ended since the owner last looked, for the phone to open on. */
function newestUnseen(): string | null {
  const db = getDatabase();
  let newest: string | null = null;
  let at = readSeenAt(db);
  for (const job of shownJobs(db)) {
    if (job.endedAt === null || job.endedAt <= at || !isTold(job)) continue;
    newest = job.id;
    at = job.endedAt;
  }
  return newest;
}

async function readMobileBotHome(): Promise<MobileBotHome> {
  const {
    profile,
    status,
    needsYou,
    lastLine,
    unread,
    chatId,
    subChatId,
    needsLogin,
    live,
    tasks,
    items,
    replyTimes,
    asksToSend,
  } = await readBotHome();
  const summary = { profile, status, needsYou, lastLine, unread };
  const doing = live?.doing ?? null;
  return {
    ...summary,
    chatId,
    subChatId,
    needsLogin,
    doing,
    news: newestUnseen(),
    comingUp: tasks.map(toMobileTask),
    replyTimes,
    asksToSend,
    items: items.map(toMobileItem),
  };
}

/** Named by its job alone, so a phone can ask for nothing but what the bot's chat shows. */
async function readMobileBotPicture(id: string, index = 0): Promise<{ image: string | null }> {
  const item = (await readItems()).find((each) => each.id === id);
  const picture = item?.photos?.[index] ?? item?.picture;
  const served = picture ? await serveBotPicture(new URL(picture).pathname) : null;
  if (!served?.ok) return { image: null };
  const bytes = Buffer.from(await served.arrayBuffer());
  return { image: pictureForPhone(bytes, served.headers.get('Content-Type') ?? '') };
}

/** What the bot and an app's rule say to the owner here is as true on their phone. */
async function inItsWords<T>(run: () => T | Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (error instanceof TRPCError && error.code === 'CONFLICT') {
      throw new MobileApiError(409, error.message);
    }
    throw error;
  }
}

type Setting = Extract<BotRequest, { type: 'botAsksToSend' | 'botReplies' }>;

function change(request: Setting): void {
  if (request.type === 'botReplies') setReplyTimes(request.times);
  else setAsksToSend(request.on);
}

/** The same functions the computer's own buttons call, so there is one set of rules. */
function act(request: Exclude<BotRequest, { type: 'botHome' | 'botPicture' }>) {
  switch (request.type) {
    case 'botDecide':
      return decide({ id: request.id, say: request.say });
    case 'botAlways':
      return decide({ id: request.id, say: 'always', shown: request.shown });
    case 'botAnswer':
      return answerJob(request.id, request.text, request.shown);
    case 'botStop':
      return cancelJob(request.id);
    case 'botRemoveTask':
      return deleteRoutine(request.id);
    case 'botRetry':
      return retryJob(request.id);
    case 'botSeen':
      seenAt = botHost.now();
      return markSeen();
    case 'botWake':
      return setPaused(false);
    default:
      return change(request);
  }
}

export const isBotRequest = (request: MobileRequest): request is BotRequest =>
  request.type.startsWith('bot');

export async function answerBotRequest(
  request: BotRequest,
): Promise<MobileBotResponses[keyof MobileBotResponses]> {
  if (request.type === 'botHome') return readMobileBotHome();
  if (request.type === 'botPicture') return readMobileBotPicture(request.id, request.index);
  await inItsWords(() => act(request));
  return { ok: true };
}
