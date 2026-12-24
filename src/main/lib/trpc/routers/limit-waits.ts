import { z } from 'zod';
import {
  armLimitWait,
  awaitsLimit,
  carryOnNow,
  getCarryOnEnabled,
  listLimitWaits,
  saveCarryOnSetting,
} from '../../limit-waits';
import { publicProcedure, router } from '../index';

const tab = z.object({ subChatId: z.string().min(1) });

/** Chats stopped at a usage limit or cut off by Frink closing, and the "Carry on by itself" setting. */
export const limitWaitsRouter = router({
  list: publicProcedure.query(() => listLimitWaits()),
  holdsQueued: publicProcedure
    .input(tab.extend({ queuedAt: z.number() }))
    .query(({ input }) => awaitsLimit(input.subChatId, input.queuedAt)),
  setting: publicProcedure.query(() => ({ enabled: getCarryOnEnabled() })),
  setSetting: publicProcedure
    .input(z.object({ enabled: z.boolean() }))
    .mutation(({ input }) => saveCarryOnSetting(input.enabled)),
  setArmed: publicProcedure
    .input(tab.extend({ armed: z.boolean() }))
    .mutation(({ input }) => armLimitWait(input.subChatId, input.armed)),
  carryOnNow: publicProcedure.input(tab).mutation(({ input }) => carryOnNow(input.subChatId)),
});
