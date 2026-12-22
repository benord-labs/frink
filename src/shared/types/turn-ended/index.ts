import { z } from 'zod';

/** Main tells the window how a turn the window did not stream ended. Never sent for a stopped turn. */
export const turnEndedSchema = z.object({
  chatId: z.string(),
  subChatId: z.string(),
  /** The turn leaves background work running, so it is finished only once that wait is over. */
  held: z.boolean(),
  failed: z.boolean(),
  /** A Flow step: its Flow announces the run, so the step itself makes no sound. */
  flow: z.boolean(),
});

export type TurnEndedPayload = z.infer<typeof turnEndedSchema>;
