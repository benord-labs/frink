import { z } from 'zod';
import { HAND_OVER_KINDS } from '../../../../shared/types/hand-over';

// The tools that have the owner type what the agent never sees.

export const pageId = z
  .string()
  .min(1)
  .max(64)
  .optional()
  .describe('A pageId from browser_status. Default: your own page in this chat.');

export const browserHandOverInputSchema = z.strictObject({
  pageId,
  for: z
    .enum(HAND_OVER_KINDS)
    .describe(
      'payment: card or bank details, and the button that pays. details: anything else that is private, such as a passport number. sign_in: a sign-in that browser_login cannot do, such as a code or "Sign in with Google".',
    ),
});

export const browserLoginInputSchema = z.strictObject({
  pageId,
  newPassword: z
    .boolean()
    .optional()
    .describe(
      'True where the page makes a password, for a new account or to replace an old one; false where it signs in. Left out, Frink goes by how the page marks its fields.',
    ),
});
