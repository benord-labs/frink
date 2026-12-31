import { z } from 'zod';

const named = z.object({ name: z.string(), value: z.string() });

/** A message written on a page, and what is about to be pressed there. */
export const writtenSchema = z.object({
  /** Without the query and hash, which mail sites change while a draft is saved. */
  url: z.string(),
  /** That query and hash, on a page that shows no address: they may be all that says who it goes to. */
  thread: z.string().optional(),
  title: z.string(),
  /** What is pressed, as the page names it; null when that cannot be told. */
  button: z.string().nullable(),
  /** The other filled fields, such as a subject, and the addresses shown beside the message. */
  fields: z.array(named),
  messages: z.array(named),
  /** A short text in a line, which may as well be a name or a price: the agent has to say. */
  isUnsure: z.boolean().optional(),
});
export type Written = z.infer<typeof writtenSchema>;

/** What the owner is shown before it goes: each field, then the words themselves, whole. */
export function writtenText({ title, button, fields, messages }: Written): string {
  const about = fields.map(({ name, value }) => (name ? `${name}: ${value}` : value));
  // In a chat, the page's title is often all that says who it goes to.
  if (title.trim()) about.push(`Page: ${title.trim().slice(0, 100)}`);
  if (button) about.push(`Button: ${button}`);
  return [about.join('\n'), ...messages.map(({ value }) => value)].filter(Boolean).join('\n\n');
}
