import { observable } from '@trpc/server/observable';
import { z } from 'zod';
import { replyTimesSchema } from '../../../../shared/lib/bot/replies';
import {
  BOT_COLOURS,
  BOT_FACT_MAX,
  BOT_HATS,
  BOT_NAME_MAX,
  BOT_BODIES,
  type BotHome,
  type BotSummary,
} from '../../../../shared/types/bot';
import { setAppBotMode } from '../../apps';
import { appBotSchema } from '../../apps/installed';
import {
  answerJob,
  cancelJob,
  decide,
  deleteRoutine,
  dropFact,
  forgetAllFacts,
  markSeen,
  readBotHome,
  readCustomize,
  readFiles,
  readSummary,
  readTrails,
  restoreFact,
  retryJob,
  setFact,
  setMemory,
  setPaused,
  setProfile,
  setReplyTimes,
  watchBot,
} from '../../bot';
import { publicProcedure, router } from '../index';

const byId = z.object({ id: z.string().min(1).max(64) });

const decision = z.discriminatedUnion('say', [
  byId.extend({ say: z.enum(['yes', 'no']) }),
  byId.extend({ say: z.literal('always'), shown: appBotSchema }),
]);

const profile = z
  .object({
    name: z.string().trim().min(1).max(BOT_NAME_MAX),
    body: z.enum(BOT_BODIES),
    colour: z.enum(BOT_COLOURS),
    hat: z.enum(BOT_HATS),
  })
  .partial();

/** Frink's bot as its owner sees and steers it. Apps ask for jobs at an address of their own. */
export const botRouter = router({
  /** The bot's one chat and what it shows beside its messages. Makes the chat the first time. */
  home: publicProcedure.query(() => readBotHome()),
  /** The same, at once and then whenever any of it changes. */
  homeLive: publicProcedure.subscription(() =>
    observable<BotHome>((emit) => watchBot(readBotHome, emit.next)),
  ),
  /** The bot's row in the sidebar, at once and then whenever it changes. */
  summaryLive: publicProcedure.subscription(() =>
    observable<BotSummary>((emit) => watchBot(readSummary, emit.next)),
  ),
  /** The bot's chat is in front of the owner. */
  seen: publicProcedure.mutation(() => markSeen()),
  setProfile: publicProcedure.input(profile).mutation(({ input }) => setProfile(input)),
  setReplyTimes: publicProcedure
    .input(replyTimesSchema)
    .mutation(({ input }) => setReplyTimes(input)),
  files: publicProcedure.query(() => readFiles()),
  /** The pages its jobs were on. */
  pages: publicProcedure.query(() => readTrails()),
  customize: publicProcedure.query(() => readCustomize()),
  /** The owner's yes, always or no to what waits for them. */
  decide: publicProcedure.input(decision).mutation(({ input }) => decide(input)),
  setPaused: publicProcedure
    .input(z.object({ paused: z.boolean() }))
    .mutation(({ input }) => setPaused(input.paused)),
  /** Takes an app's "always" back, so it asks each time again. */
  askFirst: publicProcedure.input(byId).mutation(({ input }) => setAppBotMode(input.id, 'ask')),
  /** Has an app give the bot no work and read no pages. */
  turnAppOff: publicProcedure.input(byId).mutation(({ input }) => setAppBotMode(input.id, 'off')),
  /** Tries a job that failed again. */
  retry: publicProcedure.input(byId).mutation(({ input }) => retryJob(input.id)),
  cancel: publicProcedure.input(byId).mutation(({ input }) => cancelJob(input.id)),
  answer: publicProcedure
    .input(byId.extend({ text: z.string().trim().min(1).max(4_000) }))
    .mutation(({ input }) => answerJob(input.id, input.text)),
  deleteRoutine: publicProcedure.input(byId).mutation(({ input }) => deleteRoutine(input.id)),
  /** The owner's own words for something the bot knows about them. */
  setFact: publicProcedure
    .input(byId.extend({ text: z.string().trim().min(1).max(BOT_FACT_MAX) }))
    .mutation(({ input }) => setFact(input.id, input.text)),
  forgetFact: publicProcedure.input(byId).mutation(({ input }) => dropFact(input.id)),
  /** Undoes that, until Frink closes or everything is forgotten. */
  restoreFact: publicProcedure.input(byId).mutation(({ input }) => restoreFact(input.id)),
  forgetAllFacts: publicProcedure.mutation(() => forgetAllFacts()),
  /** `shown` is the text the edit began from; returns what is kept. */
  setMemory: publicProcedure
    .input(z.object({ memory: z.string(), shown: z.string() }))
    .mutation(({ input }) => setMemory(input.memory, input.shown)),
});
