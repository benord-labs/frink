import { z } from 'zod';
import { replyTimesSchema } from '../../../../../shared/lib/bot/replies';
import {
  BOT_BODIES,
  BOT_COLOURS,
  BOT_HATS,
  BOT_MEMORY_MAX,
  BOT_NAME_MAX,
} from '../../../../../shared/types/bot';
import { SERVICE_NAMES } from '../../services/names';
import { lookSchema } from '../../tools';
import { daySchema, onceSchema, repeatSchemas } from '../../when';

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

const sitesSchema = z
  .union([z.literal('any'), z.array(z.string().max(2_048)).max(20)])
  .default('any');
const appsSchema = z.array(z.string().max(120)).max(20).default([]);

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
  show_before_sending: z.object({ on: z.boolean() }),
  remember: z.object({
    text: line(BOT_MEMORY_MAX).describe('One instruction, in plain words.'),
    // The daily look asks itself the same, so a call without it is no harm.
    staysOutOf: z
      .array(z.enum(SERVICE_NAMES))
      .catch([])
      .describe(
        'The services of theirs this line says you should not read, sum up or go into, or calls private, in whatever words. One you cannot be sure about counts too. Jira is Atlassian. Empty when it is about something else, such as how you write an email.',
      ),
  }),
  forget: z.object({ text: line(BOT_MEMORY_MAX).describe('Words of the instruction to drop.') }),
  schedule: z.object({
    id: z.string().max(64).optional().describe('A task to change, from tasks. Leave out for new.'),
    title: line(120).describe('A few words the owner would use.'),
    instructions: line(8_000).describe(
      'Everything the job needs to know: it runs on its own and cannot see this chat. A run that finds nothing tells the owner nothing; write that it should only if they asked for it. For a reminder, the words the owner is told.',
    ),
    when: whenSchema,
    reminder: z
      .boolean()
      .default(false)
      .describe(
        'True to only tell the owner something at that time, such as "Call the bank". Nothing is looked up or done.',
      ),
    unasked: z
      .boolean()
      .default(false)
      .describe(
        'True for a one-time reminder the owner did not ask for: you set it by yourself, for between 8:00 and 22:00.',
      ),
    sites: sitesSchema.describe(
      "'any' to look at any public site and change nothing, or the exact sites it may also act on.",
    ),
    apps: appsSchema.describe(
      "Names of the owner's apps whose tools it needs. A run that starts on an app's news is given the news and its details: leave that app out unless the owner asked you to look something up in it.",
    ),
  }),
  look_later: lookSchema.extend({
    title: line(120).describe('A few words the owner would use.'),
    sites: sitesSchema.describe(
      "'any' to look at any public site, or the exact sites it needs, where you are signed in as the owner.",
    ),
    apps: appsSchema.describe("Names of the owner's apps it needs to look in."),
  }),
  own_looks: z.object({
    which: z
      .enum(['daily', 'all'])
      .describe(
        'daily: only the look once a day over what is new in their mail and other services. all: that one, and also looking again at one thing later on. Take daily when they speak of the daily look.',
      ),
    on: z.boolean(),
    service: z
      .enum(SERVICE_NAMES)
      .optional()
      .describe(
        'Only this one: false keeps the daily look out of it, true has it read there again. Call it once for each. Jira is Atlassian. Leave out to turn the looks themselves off or on.',
      ),
  }),
  unschedule: z.object({ id: line(64) }),
  skip: z.object({
    id: line(64).describe('A task that repeats, from tasks.'),
    first: daySchema.describe('The first day without it, like 2030-01-31.'),
    last: daySchema.describe('The last day without it; the same as first for one day.'),
    back: z.boolean().default(false).describe('True to have it on those days after all.'),
  }),
  tasks: z.object({}),
  their_chats: z.object({}),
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
  show_before_sending:
    'Turned on, the owner sees each message and says yes before you, a sub-agent or a task of theirs can send it. For when they want to see messages before they go out, also when a standing instruction already says so. Only they can turn it off, under Customize, Replies.',
  remember:
    "Adds one line to the owner's standing instructions, which you and every job follow. A line there does not stop what is set up already, nor an app's news, which reaches the owner without you. So when they want to hear less, look in tasks too: drop the reminders they no longer want, and turn off the news they mean, or ask which when that is not clear.",
  forget: "Drops the one line of the owner's standing instructions that has these words.",
  schedule:
    'Sets up a reminder, or work you do later or regularly in the background. Or changes one. When the owner brings you something of theirs with a last day still to come, such as a bill or a form, set one reminder a few days before it, without being asked, and say so in a few words. Not when it is done already, or when they have it covered. Work you set up cannot reach their connected services, such as mail: do not promise to look there. When they want to know if an answer does not come, set a reminder that asks them whether it came.',
  look_later:
    'Has you look at something again later, once, by yourself, to follow it through, such as whether an answer or a parcel came. Call it before you reply whenever you wrote to someone for the owner and their answer is still to come, and say when you will look. It runs in the background, only reads, and the owner hears of it only if there is something to tell. It cannot reach their connected services, such as mail: do not promise to look there. For what the owner asks you to do later, use schedule.',
  own_looks:
    'Turns off that you look at things by yourself, when the owner does not want that, or on again. Turn off only what they mean: without the daily look you can still follow one thing through. When they do not want you in one of their services, such as "not my mail", give that service: this keeps you out of it, and an instruction you remember does not.',
  unschedule:
    'Drops a task, reminder or look that is coming up. When the owner tells you that something is done, paid or here, look in tasks and drop what you had set for exactly that, without being asked; leave the rest.',
  skip: 'Leaves out some days of a task or reminder that repeats, which then goes on by itself: today when it is done already, or while the owner is away or does not need it. Call it once for each stretch of days. Or brings such days back.',
  tasks:
    'What is coming up, running and waiting for the owner, also in their other chats in Frink, what ended last, whether you looked through their mail and other services today, their apps with what each can tell them and told them last, and the time now.',
  their_chats:
    'What the owner last wrote in their other chats in Frink, when, and how each stands, newest first. For what they were doing, or where they left something. Frink sees nothing they do outside it.',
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
