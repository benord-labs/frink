import { observable } from '@trpc/server/observable';
import { z } from 'zod';
import type { NoticedSwitch } from '../../../../../shared/types/noticed';
import { noticing } from '../../../../windows/noticing';
import { publicProcedure, router } from '../../index';

/** A length, never a time: a made-up day has another clock than the page. */
const length = z.object({ length: z.number().int().positive().nullable() });

/** What was in front of the owner while they let Frink notice. Only the page "Where was I" may ask:
 * none of this goes to a model, a log or a usage count. */
export const noticedRouter = router({
  switchLive: publicProcedure.subscription(() =>
    observable<NoticedSwitch>((emit) => noticing.watchSwitch(emit.next)),
  ),
  page: publicProcedure.query(() => noticing.readPage()),
  find: publicProcedure
    .input(z.object({ query: z.string().max(200) }))
    .query(({ input }) => noticing.find(input.query)),
  turnOn: publicProcedure.mutation(() => noticing.turnOn()),
  turnOff: publicProcedure.mutation(() => noticing.turnOff()),
  pause: publicProcedure.input(length).mutation(({ input }) => noticing.pause(input.length)),
  forget: publicProcedure.input(length).mutation(({ input }) => noticing.forget(input.length)),
  never: publicProcedure
    .input(z.object({ app: z.string().min(1), name: z.string(), site: z.string().nullable() }))
    .mutation(({ input }) => noticing.never(input)),
  allow: publicProcedure
    .input(z.union([z.object({ app: z.string() }), z.object({ site: z.string() })]))
    .mutation(({ input }) => noticing.allow(input)),
});
