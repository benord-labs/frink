import { z } from 'zod';

/** What a window belongs to. Known before anything in it is read, and what a rule can block. */
const whereSchema = z.strictObject({
  /** The app's own identifier. Rules use it; nothing may work out what happened from it. */
  app: z.string().min(1).max(200),
  /** The app's name, only to show the owner. */
  name: z.string().max(200),
  /** The site of a web page, null for anything else. Left out when the watcher can't tell. */
  site: z.string().max(253).nullable().optional(),
  /** Left out when the watcher can't tell. */
  isPrivate: z.boolean().optional(),
});
export type Where = z.infer<typeof whereSchema>;

const share = z.number().min(0).max(1);

const partSchema = z
  .strictObject({
    /** Left out when the app doesn't say, never guessed. `hint` is the grey text of an empty field. */
    role: z.enum(['title', 'heading', 'text', 'field', 'hint', 'button', 'link', 'row']).optional(),
    text: z.string().max(4_000).optional(),
    /** Why the text, or the rest of it, isn't here. */
    missing: z.enum(['password', 'unreadable', 'cut']).optional(),
    /** Left, top, width and height, as shares of the window. */
    box: z.tuple([share, share, share, share]).optional(),
    /** What the owner types goes here. */
    hasFocus: z.boolean().optional(),
  })
  .refine(
    ({ text, missing }) => (text === undefined) === (missing !== undefined && missing !== 'cut'),
    {
      message: 'A part has its text or says why not',
    },
  );
export type Part = z.infer<typeof partSchema>;

const at = z.number().int().nonnegative();

/** The front window at one moment: what could be read in it, not what it means or who did it. */
export const lookSchema = z.strictObject({
  at,
  /** The same while this window stays open. Made up by the watcher, not the system's own number. */
  window: z.string().min(1).max(64),
  where: whereSchema,
  /** The window that was in front before this one has closed. Left out when it hasn't, or when the
   * watcher can't tell. A message window closes when its message goes, and also when it doesn't. */
  afterClosed: z.boolean().optional(),
  /** A picture is only for words the app itself doesn't give. */
  from: z.enum(['app', 'picture']),
  /** In reading order. */
  parts: z.array(partSchema).max(500),
});

/** From here on nothing is known, until the next look. */
const gapSchema = z.strictObject({
  at,
  gap: z.enum([
    'off',
    'paused',
    'locked',
    'asleep',
    'no permission',
    'crashed',
    /** A window it may not read, or can't tell whether it may. */
    'not allowed',
    /** Too much at once, or something that couldn't be read. */
    'missed',
    'forgotten',
  ]),
});

/** Everything a watcher can tell. What isn't listed here is refused, a picture or a key press too. */
const seenSchema = z.union([lookSchema, gapSchema]);

export type Look = z.infer<typeof lookSchema>;
export type Gap = z.infer<typeof gapSchema>;
export type Seen = Look | Gap;

/** Reads one line of a watcher; null when it isn't in this shape. */
export function readSeen(line: string): Seen | null {
  try {
    return seenSchema.parse(JSON.parse(line));
  } catch {
    return null;
  }
}

/** The number is what a claim points at. It goes when the entry is forgotten. */
export type Kept = Seen & { id: number };

export const isLook = <T extends Seen>(seen: T): seen is Extract<T, { parts: unknown }> =>
  'parts' in seen;

export const sameThing = (a: Part, b: Part): boolean =>
  a === b || (a.role === b.role && a.text === b.text && a.missing === b.missing);

/** What a window shows now that it didn't before, and the other way round. Moving is no change.
 * Scrolling is, so something that went is not proof that it was sent or deleted. */
export function whatChanged(before: Look, after: Look) {
  const [a, b] = [before.parts, after.parts];
  // Most of a page stays as it was, and only what is between has to be compared.
  let start = 0;
  while (start < a.length && start < b.length && sameThing(a[start]!, b[start]!)) start++;
  let end = 0;
  const most = Math.min(a.length, b.length) - start;
  while (end < most && sameThing(a.at(-1 - end)!, b.at(-1 - end)!)) end++;
  const [was, is] = [a.slice(start, a.length - end), b.slice(start, b.length - end)];
  return { came: partsNotIn(was, is), went: partsNotIn(is, was) };
}

function partsNotIn(others: Part[], parts: Part[]): Part[] {
  // By the text itself: gluing the role to it would copy every long text.
  const spare = new Map<string | undefined, Part[]>();
  for (const part of others) {
    const alike = spare.get(part.text);
    if (alike) alike.push(part);
    else spare.set(part.text, [part]);
  }
  return parts.filter((part) => {
    const alike = spare.get(part.text) ?? [];
    const index = alike.findIndex((each) => sameThing(each, part));
    if (index >= 0) alike.splice(index, 1);
    return index < 0;
  });
}
