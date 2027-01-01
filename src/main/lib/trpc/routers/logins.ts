import { TRPCError } from '@trpc/server';
import { observable } from '@trpc/server/observable';
import log from 'electron-log';
import { z } from 'zod';
import type { LoginRequest } from '../../../../shared/types/login';
import {
  answerRequest,
  deleteLogin,
  listLogins,
  resumeAsker,
  watchRequests,
} from '../../browser/logins';
import { getDatabase } from '../../db';
import { publicProcedure, router } from '../index';

const answerInput = z.object({
  id: z.string().min(1),
  /** Null for "Not now". */
  login: z
    .object({ username: z.string().trim(), password: z.string().min(1), save: z.boolean() })
    .nullable(),
});

/** The login popup and the saved logins. A password comes in here once and never goes out. */
export const loginsRouter = router({
  requests: publicProcedure.subscription(() =>
    observable<LoginRequest[]>((emit) => watchRequests(emit.next)),
  ),

  answer: publicProcedure.input(answerInput).mutation(({ input }) => {
    const asker = answerRequest(input.id, input.login);
    if (!asker) {
      const message = 'Nobody needs this login any more. Its page was closed.';
      throw new TRPCError({ code: 'NOT_FOUND', message });
    }
    if (input.login) {
      resumeAsker(asker).catch((error) => log.warn('[logins] could not go on', error));
    }
  }),

  list: publicProcedure.query(() => listLogins(getDatabase())),

  delete: publicProcedure
    .input(z.object({ origin: z.string().min(1) }))
    .mutation(({ input }) => deleteLogin(getDatabase(), input.origin)),
});
