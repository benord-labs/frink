import { z } from 'zod';
import { replyTimesSchema } from '../../../../../shared/lib/bot/replies';
import {
  BOT_BODIES,
  BOT_COLOURS,
  BOT_FACT_MAX,
  BOT_HATS,
  BOT_MEMORY_MAX,
  BOT_NAME_MAX,
} from '../../../../../shared/types/bot';
import { onceSchema, repeatSchemas } from '../../when';

const line = (max: number) => z.string().trim().min(1).max(max);

const whenSchema = z.discriminatedUnion('kind', [
  ...repeatSchemas,
  z.object({
    kind: z.literal('once'),
    at: onceSchema,
  }),
  z
    .object({
      kind: z.literal('event'),
      app: line(120),
      event: line(32).describe('Its id, from tasks.'),
    })
    .describe('Each time one of their apps tells this news, at that moment.'),
]);

export const schemas = {
  change_look: z.object({
    name: line(BOT_NAME_MAX).optional(),
    body: z.enum(BOT_BODIES).optional(),
    colour: z.enum(BOT_COLOURS).optional(),
    hat: z.enum(BOT_HATS).optional(),
  }),
  sleep: z.object({}),
  reply_times: z.object({
    wait: replyTimesSchema.shape.wait
      .optional()
      .describe('Seconds, from the shortest to the longest.'),
    quiet: replyTimesSchema.shape.quiet
      .optional()
      .describe("The hours nobody is answered, in the owner's local time; null for none."),
  }),
  remember: z.object({ text: line(BOT_MEMORY_MAX).describe('One instruction, in plain words.') }),
  forget: z.object({ text: line(BOT_MEMORY_MAX).describe('Words of the instruction to drop.') }),
  remember_fact: z.object({
    text: line(BOT_FACT_MAX).describe(
      'The gist in a few words, not their whole message: "Sells phones in Springfield", "Doesn\'t sell laptops", "Mum lives in Riverton". Keep to their words, with dates and numbers as they wrote them: the day it was said is kept with it. Add nothing they did not say.',
    ),
    instead_of: line(BOT_FACT_MAX)
      .optional()
      .describe(
        'Words of a fact this one corrects or adds to, or, when they are full, the one least worth keeping.',
      ),
    passing: z
      .boolean()
      .default(false)
      .describe('True when it will not matter anymore in a few weeks.'),
  }),
  forget_fact: z.object({
    text: line(BOT_FACT_MAX).describe("Words of the fact to drop, or 'everything'."),
  }),
  look_back: z.object({ about: line(200).describe('A few words to look for, not a question.') }),
  schedule: z.object({
    id: z.string().max(64).optional().describe('A task to change, from tasks. Leave out for new.'),
    title: line(120).describe('A few words the owner would use.'),
    instructions: line(8_000).describe(
      'Everything the job needs to know: it runs on its own and cannot see this chat. For a reminder, the words the owner is told.',
    ),
    when: whenSchema,
    reminder: z
      .boolean()
      .default(false)
      .describe(
        'True to only tell the owner something at that time, such as "Call the bank". Nothing is looked up or done.',
      ),
    sites: z
      .union([z.literal('any'), z.array(z.string().max(2_048)).max(20)])
      .default('any')
      .describe(
        "'any' to look at any public site and change nothing, or the exact sites it may also act on.",
      ),
    apps: z
      .array(z.string().max(120))
      .max(20)
      .default([])
      .describe(
        "Names of the owner's apps whose tools it needs. A run that starts on an app's news is given the news and its details: leave that app out unless the owner asked you to look something up in it.",
      ),
  }),
  unschedule: z.object({ id: line(64) }),
  tasks: z.object({}),
  stop: z.object({ id: line(64).describe('What runs or waits, from tasks.') }),
  answer: z.object({
    id: line(64).describe('What waits, from tasks.'),
    reply: line(4_000).describe("'yes', 'always' or 'no' to a request, or what the owner said."),
  }),
  set_app: z.object({
    app: line(120),
    may: z
      .enum(['always', 'ask', 'never'])
      .optional()
      .describe('Whether it may give you work. never also stops the pages it reads by itself.'),
    news: z.enum(['on', 'off']).optional().describe('Whether the owner hears what it tells.'),
    event: line(32)
      .optional()
      .describe('With news: only this event, by its id from tasks. Leave out for all of it.'),
  }),
};
export type Name = keyof typeof schemas;
export type Input<N extends Name> = z.output<(typeof schemas)[N]>;

const DESCRIPTIONS: Record<Name, string> = {
  change_look: 'Changes your name, body, colour or hat. Give only what changes.',
  sleep: 'Puts you to sleep: you start nothing until they write to you or poke you.',
  reply_times:
    'When you answer people for an app: how long you wait first, and your quiet hours. Give only what changes, or nothing to read them.',
  remember: "Adds one line to the owner's standing instructions, which you and every job follow.",
  forget: "Drops the one line of the owner's standing instructions that has these words.",
  remember_fact: 'Keeps one thing the owner just told you about themselves, their life or work.',
  forget_fact: 'Drops the one fact that has these words, once the owner says it is not so.',
  look_back: 'Finds what was said in this chat, or came of a job, however long ago.',
  schedule:
    'Sets up a reminder, or work you do later or regularly in the background. Or changes one.',
  unschedule: 'Drops a task that is coming up.',
  tasks:
    'What is coming up, running and waiting for the owner, what ended last, their apps with what each can tell them and told them last, and the time now.',
  stop: 'Ends a job that runs or waits.',
  answer: "Passes on the owner's reply to something that waits for them.",
  set_app:
    'Sets whether an app may give you work (always at once, ask each time, or never), or turns its news off or on.',
};

export const HOME_TOOLS = Object.entries(schemas).map(([name, schema]) => ({
  name,
  // SAFETY: the keys of `schemas` are the names.
  description: DESCRIPTIONS[name as Name],
  inputSchema: z.toJSONSchema(schema, { io: 'input' }),
}));
