import { TRPCError } from '@trpc/server';
import { observable } from '@trpc/server/observable';
import { z } from 'zod';
import type { HandOver } from '../../../../shared/types/hand-over';
import { declineTurn, finishTurn, openTurn, watchTurns } from '../../browser/hand-over';
import { publicProcedure, router } from '../index';

const turnInput = z.object({ id: z.string().min(1) });

const gone = () => new TRPCError({ code: 'NOT_FOUND', message: 'Nobody waits for this any more.' });

/** The owner's turns on pages that no agent can see meanwhile. */
export const handOversRouter = router({
  all: publicProcedure.subscription(() => observable<HandOver[]>((emit) => watchTurns(emit.next))),

  /** They go to the page; gives the chat it is in. */
  open: publicProcedure.input(turnInput).mutation(({ input }) => {
    const chatId = openTurn(input.id);
    if (!chatId) throw gone();
    return chatId;
  }),

  decline: publicProcedure
    .input(z.object({ chatId: z.string().min(1) }))
    .mutation(({ input }) => declineTurn(input.chatId)),

  /** They are done. `isTyped`: what they typed still stands on the page, so they say what to do with
   * that first. */
  finish: publicProcedure
    .input(turnInput.extend({ leftover: z.enum(['clear', 'show']).optional() }))
    .mutation(async ({ input }) => {
      const now = await finishTurn(input.id, input.leftover);
      if (!now) throw gone();
      return { isTyped: now === 'typed' };
    }),
});
