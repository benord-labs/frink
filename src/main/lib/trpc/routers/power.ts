import { z } from 'zod';
import {
  getKeepAwakeEnabled,
  getPhoneAwakeEnabled,
  setKeepAwakeEnabled,
  setPhoneAwakeEnabled,
} from '../../power';
import { publicProcedure, router } from '../index';

export const powerRouter = router({
  keepAwakeWhileWorking: publicProcedure.query(() => ({ enabled: getKeepAwakeEnabled() })),
  setKeepAwakeWhileWorking: publicProcedure
    .input(z.object({ enabled: z.boolean() }))
    .mutation(({ input }) => ({ enabled: setKeepAwakeEnabled(input.enabled) })),
  stayAwakeForPhone: publicProcedure.query(() => ({ enabled: getPhoneAwakeEnabled() })),
  setStayAwakeForPhone: publicProcedure
    .input(z.object({ enabled: z.boolean() }))
    .mutation(({ input }) => ({ enabled: setPhoneAwakeEnabled(input.enabled) })),
});
