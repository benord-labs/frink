import { z } from 'zod';

export const SHOW_PICTURES = 'show_pictures';

export const showPicturesSchema = z.strictObject({
  paths: z
    .array(z.string().min(1))
    .min(1)
    .max(6)
    .describe(
      'Full paths of the pictures, at most 6: PNG, JPEG, WebP, GIF or an iPhone photo (HEIC).',
    ),
  caption: z
    .string()
    .trim()
    .max(120)
    .optional()
    .describe('A few words under each picture, such as "Before". Leave out when it needs none.'),
});

export const SHOW_PICTURES_TOOL = {
  name: SHOW_PICTURES,
  description: [
    'Show the user pictures that are files on this computer, in the chat itself. Use it whenever they ask to see, or to be sent, a picture you have the path of, one they sent earlier included.',
    'A path, a link or the name of a file in your reply shows only its name, and nothing on their phone. The user sees each picture as soon as this returns, so do not link it as well.',
    'It does not show the pictures to you. For any other kind of file, link its path in your reply.',
  ].join('\n'),
  annotations: { readOnlyHint: true },
  inputSchema: z.toJSONSchema(showPicturesSchema, { io: 'input' }),
};

/** One line for the server's instructions, so the agent knows of the tool before it looks. */
export const SHOW_PICTURES_HINT =
  'To show or send the user a picture that is a file, call show_pictures: a path or link in a reply shows only its name.';
