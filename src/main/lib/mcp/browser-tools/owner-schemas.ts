import { z } from 'zod';

// The tools that have the owner type what the agent never sees.

export const pageId = z
  .string()
  .min(1)
  .max(64)
  .optional()
  .describe('A pageId from browser_status. Default: your own page in this chat.');

export const browserLoginInputSchema = z.strictObject({
  pageId,
  newPassword: z
    .boolean()
    .optional()
    .describe(
      'True where the page makes a password, for a new account or to replace an old one; false where it signs in. Left out, Frink goes by how the page marks its fields.',
    ),
});
