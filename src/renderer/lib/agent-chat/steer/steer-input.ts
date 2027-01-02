import { z } from 'zod';

/** What a `tool-Steer` part holds: the words as they were typed, and where its pictures are saved. */
export const steerInputSchema = z.object({
  text: z.string(),
  pictures: z.array(z.string()).default([]),
});
