import { z } from 'zod';

/** What the phone's share extension leaves for the app, as `expo-sharing` stores it. */
export const sharedPayloadsSchema = z.array(z.object({ value: z.string(), shareType: z.string() }));
export type SharedPayload = z.infer<typeof sharedPayloadsSchema>[number];

const shareSchema = z.object({
  id: z.string(),
  text: z.string(),
  photos: z.array(z.object({ uri: z.string(), name: z.string() })),
});
export type Share = z.infer<typeof shareSchema>;

/** The shares the phone keeps until they are in a message box. `taken` is what the extension left that
 *  is already in `shares`, until it is cleared there. */
export const savedSharesSchema = z.object({
  taken: z.string().nullable(),
  shares: z.array(shareSchema),
});
export type SavedShares = z.infer<typeof savedSharesSchema>;
