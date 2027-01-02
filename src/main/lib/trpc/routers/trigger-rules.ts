/** Trigger rules have no v1 consumer; only the event-type catalog lookup the dropdowns use remains. */

import { z } from 'zod';
import { PROVIDER_IDS } from '../../../../shared/integrations/providers';
import { getEventTypes } from '../../../../shared/integrations/selectors';
import { publicProcedure, router } from '../index';

export const triggerRulesRouter = router({
  getEventTypes: publicProcedure
    .input(z.object({ provider: z.string().refine((id) => PROVIDER_IDS.includes(id)) }))
    .query(({ input }) => getEventTypes(input.provider)),
});
