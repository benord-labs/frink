import { z } from 'zod';
import { type BotReplyTimes, replyTimesSchema } from '../../lib/bot/replies';
import type { BotItem, BotSummary, BotTask } from '../bot';

const id = z.string().min(1).max(64);

/** What the phone may ask of the bot. An older computer answers any of them as an unknown request, and
 * says nothing of the bot in its overview, so a newer phone never offers them there. */
export const mobileBotRequests = [
  // Reads its chat's work, and makes the chat the first time, as opening it on the computer does.
  z.object({ type: z.literal('botHome') }),
  // Apart from the rest, as a picture is far bigger than everything else about a job.
  // `index` is for one of the photos of news. An older computer leaves it out and sends the first.
  z.object({ type: z.literal('botPicture'), id, index: z.number().int().min(0).max(9).optional() }),
  z.object({ type: z.literal('botDecide'), id, say: z.enum(['yes', 'no']) }),
  // `shown` is what stood under the button; the computer refuses if the app now asks for anything else.
  z.object({
    type: z.literal('botAlways'),
    id,
    shown: z
      .object({ sites: z.array(z.string().max(300)).min(1).max(20), why: z.string().max(500) })
      .strict(),
  }),
  // `shown` is the message above a button they pressed: the computer refuses if it now asks about another.
  z.object({
    type: z.literal('botAnswer'),
    id,
    text: z.string().trim().min(1).max(4_000),
    shown: z.string().optional(),
  }),
  z.object({ type: z.literal('botStop'), id }),
  z.object({ type: z.literal('botRemoveTask'), id }),
  z.object({ type: z.literal('botRetry'), id }),
  z.object({ type: z.literal('botSeen') }),
  z.object({ type: z.literal('botWake') }),
  z.object({ type: z.literal('botReplies'), times: replyTimesSchema }),
  z.object({ type: z.literal('botAsksToSend'), on: z.boolean() }),
] as const;

/** The bot's row; `chatId` is null until its chat is first opened. */
export type MobileBot = BotSummary & { chatId: string | null };

/** Background work as the phone shows it. */
export type MobileBotItem = Omit<
  BotItem,
  'app' | 'picture' | 'photos' | 'live' | 'subChatId' | 'beginsAt'
> & {
  /** An older computer does not say. */
  beginsAt?: number | null;
  app: { id: string; name: string } | null;
  /** An app only told this, in `summary`: nothing is to be done about it. */
  isNews?: boolean;
  /** `botPicture` answers it. */
  hasPicture: boolean;
  /** How many photos came with news. An older computer does not say. */
  photoCount?: number;
  /** What it does right now, in a few words. */
  doing: string | null;
};

/** What it will do by itself, as the phone lists it. */
export type MobileBotTask = Pick<BotTask, 'id' | 'title' | 'whenSays' | 'nextAt' | 'isOwn'> & {
  /** It looks again and again, so no single time says when. */
  isWatching: boolean;
};

export type MobileBotHome = BotSummary & {
  chatId: string;
  subChatId: string;
  /** There is no Claude login for it to work on. */
  needsLogin: boolean;
  /** What it does for the reply it is writing; null when there are no words for that. */
  doing: string | null;
  /** The newest that ended since the owner last looked. */
  news: string | null;
  /** Soonest first; an older computer does not say. */
  comingUp?: MobileBotTask[];
  /** An older computer has no such setting. */
  replyTimes?: BotReplyTimes;
  asksToSend?: boolean;
  /** Oldest first. */
  items: MobileBotItem[];
};

export type MobileBotResponses = {
  botHome: MobileBotHome;
  /** A data URL; null when there is none anymore, or it is too big to send. */
  botPicture: { image: string | null };
  botDecide: { ok: true };
  botAlways: { ok: true };
  botAnswer: { ok: true };
  botStop: { ok: true };
  botRemoveTask: { ok: true };
  botRetry: { ok: true };
  botSeen: { ok: true };
  botWake: { ok: true };
  botReplies: { ok: true };
  botAsksToSend: { ok: true };
};
