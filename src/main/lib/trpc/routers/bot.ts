import { observable } from '@trpc/server/observable';
import { z } from 'zod';
import type { BotState } from '../../../../shared/types/bot';
import { siteSchema } from '../../apps/installed';
import {
  allowJob,
  answerJob,
  cancelJob,
  deleteRoutine,
  onBotChanged,
  readState,
  runRoutine,
  saveRoutine,
  setAppMode,
  setMemory,
  setPaused,
} from '../../bot';
import { publicProcedure, router } from '../index';

const byId = z.object({ id: z.string().min(1).max(64) });

const routine = z.object({
  id: z.string().max(64).optional(),
  name: z.string().trim().min(1).max(120),
  instructions: z.string().trim().min(1).max(8_000),
  when: z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('daily'),
      time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Pick a time, such as 09:00.'),
    }),
    z.object({ kind: z.literal('every'), minutes: z.number().int().min(1).max(10_080) }),
  ]),
  sites: z.array(siteSchema).max(20),
  appIds: z.array(z.string().max(32)).max(20),
  enabled: z.boolean(),
});

/** Frink's bot as its owner sees and steers it. Apps ask for jobs at an address of their own. */
export const botRouter = router({
  state: publicProcedure.query((): BotState => readState()),
  /** Fires at once, then whenever the state should be read again. */
  changed: publicProcedure.subscription(() =>
    observable<null>((emit) => {
      emit.next(null);
      return onBotChanged(() => emit.next(null));
    }),
  ),
  setPaused: publicProcedure
    .input(z.object({ paused: z.boolean() }))
    .mutation(({ input }) => setPaused(input.paused)),
  setMemory: publicProcedure
    .input(z.object({ memory: z.string() }))
    .mutation(({ input }) => setMemory(input.memory)),
  setAppMode: publicProcedure
    .input(z.object({ appId: z.string().min(1).max(32), mode: z.enum(['off', 'ask', 'auto']) }))
    .mutation(({ input }) => setAppMode(input.appId, input.mode)),
  allow: publicProcedure.input(byId).mutation(({ input }) => allowJob(input.id)),
  cancel: publicProcedure.input(byId).mutation(({ input }) => cancelJob(input.id)),
  answer: publicProcedure
    .input(byId.extend({ text: z.string().trim().min(1).max(4_000) }))
    .mutation(({ input }) => answerJob(input.id, input.text)),
  saveRoutine: publicProcedure.input(routine).mutation(({ input }) => saveRoutine(input)),
  deleteRoutine: publicProcedure.input(byId).mutation(({ input }) => deleteRoutine(input.id)),
  runRoutine: publicProcedure.input(byId).mutation(({ input }) => runRoutine(input.id)),
});
