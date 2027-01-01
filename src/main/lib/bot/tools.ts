import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { BOT_ASK_KINDS } from '../../../shared/types/bot';
import { frinkToolPartName } from '../../../shared/lib/mcp-tool-name';
import { type McpToolResult, toolResult } from '../mcp/tool-result';
import { homeTools } from './home/registry';
import {
  BOT_ASK,
  BOT_FINISH,
  BOT_FRINK_TOOLS,
  BOT_LOOK_AGAIN,
  BOT_MAY_LOOK,
  BOT_REMIND,
  type BotOutcome,
  type BotScope,
  botScope,
  judgeBotTool,
  readsOnly,
  takeBlockedNote,
} from './scope';
import { onceSchema } from './when';

const SAID_MAX = 1_000;
/** Never cut short, as the owner says yes to all of it. */
const WORDS_MAX = 4_000;
/** A job that posts or sends says so in one sentence; only one that looks things up may tell more. */
const DONE_MAX = 200;
const ASKED =
  'The owner has a question about this to answer already, so this one was not asked. Leave it, do the rest of the job, and end it with bot_finish.';
const NO_PAGE =
  'The owner does not get to see a page of this job, which stays signed out. Look on another site. If no other has it, end the job with bot_finish and say so.';
/** What stands between a summary and its proof. */
export const PROOF = '\nProof: ';

const finishSchema = z.object({
  settledQuestionIds: z
    .array(z.string().min(1).max(64))
    .max(100)
    .optional()
    .describe(
      'Ids from the earlier open questions supplied for this turn that you saw are already settled. Judge by meaning and evidence; leave open when unsure. This only closes an old question, never answers it or carries out its job.',
    ),
  ok: z.boolean().describe('True only when you saw that the job was done.'),
  summary: z
    .string()
    .trim()
    .min(1)
    .describe(
      'What you would text the owner. For something done, one short sentence and nothing else: "Posted for £120." For something looked up, only what they asked for. Never list your steps, and mention words on a page that tried to give you orders only if they changed what you did. If it was not done, only why, as the owner is already told that it was not: "The site would not load, so nothing was posted."',
    ),
  proof: z
    .string()
    .trim()
    .optional()
    .describe(
      'What you saw that shows it was done: the address of the listing, or the message as it stands in the thread. Needed when ok is true and the job could change something, unless there was nothing to do. The owner does not read it.',
    ),
  note: z
    .string()
    .trim()
    .optional()
    .describe(
      'Only for a job that runs again and again: what you saw this time, in a line or two, to compare with next time.',
    ),
  nothingNew: z
    .boolean()
    .optional()
    .describe('True when you looked and there was nothing to do. The owner is then not told.'),
  alsoSaw: z
    .string()
    .trim()
    .max(200)
    .optional()
    .describe(
      'One thing you came across that is not part of this job and that someone is waiting on the owner for, such as a person who asks when they can come. The owner is told at once, also when nothingNew is true, so leave it out of summary. One sentence: who, what they want, and when they wrote. Leave it out when nobody waits, when it can wait, or when you already told them.',
    ),
});
const askSchema = z
  .object({
    question: z
      .string()
      .trim()
      .min(1)
      .describe(
        'What you need from the owner, in one plain question. They see only this, not the page or your work, so name who and what it is about.',
      ),
    words: z
      .string()
      .trim()
      .max(WORDS_MAX)
      .optional()
      .describe(
        'Whenever you ask if you may send, post or answer something: all of that text, word for word as you would send it. The owner sees it in a box of its own below the question, so do not repeat it there.',
      ),
    to: z
      .string()
      .trim()
      .max(200)
      .optional()
      .describe('Who gets those words, or where they are posted, by name: "Ana, about the lamp".'),
    kind: z
      .enum(BOT_ASK_KINDS)
      .describe(
        'sign_in for a login, human_check for a CAPTCHA or a code, warning for a notice about the account: the owner deals with those on the page. question for anything they can answer in words.',
      ),
    about: z
      .string()
      .trim()
      .max(200)
      .optional()
      .describe('The id of what the question is about, when the job gives one to use here.'),
  })
  .refine(({ words, to }) => !words || to, 'Say in to who gets those words.');

const remindSchema = z.object({
  words: z.string().trim().min(1).max(200).describe('What the owner is told then, in their words.'),
  at: onceSchema,
  asked: z
    .boolean()
    .optional()
    .describe('True when the job itself asks for this reminder. It then comes at any hour.'),
  replaces: z
    .int()
    .min(0)
    .optional()
    .describe('Only once you were shown a list of earlier ones: the number of the one, or 0.'),
});

export const lookSchema = z.object({
  what: z
    .string()
    .trim()
    .min(1)
    .max(1_000)
    .describe('What to look at and what to look for, for a job that knows nothing of this one.'),
  saw: z
    .string()
    .trim()
    .max(SAID_MAX)
    .nullable()
    .default(null)
    .describe('How it stands now, in a line or two, to compare with then.'),
  at: onceSchema,
});

const mayLookSchema = z.object({
  services: z
    .array(
      z.object({
        service: z.string().describe('Its name, as listed.'),
        because: z
          .string()
          .optional()
          .describe(
            'First: the sentence of theirs that comes closest to keeping you out of it, or out of what it holds, word for word. Empty when none does.',
          ),
        stayOut: z
          .enum(['yes', 'no', 'unsure'])
          .describe(
            'yes when that sentence means that they do not want you in it or in what it holds. unsure when it may mean that. no only when nothing they wrote could.',
          ),
      }),
    )
    .describe('One for each connected service you have tools for.'),
});

export type ToolCall = Pick<CallToolRequest['params'], 'name' | 'arguments'>;

const TOOLS = [
  {
    name: BOT_FINISH,
    description: 'Ends the job. Call it once, last, whether or not the job worked.',
    inputSchema: z.toJSONSchema(finishSchema),
  },
  {
    name: BOT_ASK,
    description:
      'Stops the job and asks the owner. Use it when you cannot go on without them, such as at a login, a CAPTCHA or a warning that only they can clear. You carry on once they answer.',
    inputSchema: z.toJSONSchema(askSchema),
  },
  {
    name: BOT_REMIND,
    description:
      'Reminds the owner of something at a later time, once, such as when an offer ends. Nothing is looked up or done then. The job goes on.',
    inputSchema: z.toJSONSchema(remindSchema),
  },
  {
    name: BOT_LOOK_AGAIN,
    description:
      'Has you look at something of this job again later, once, by yourself, when it is not settled yet and the owner would want to know how it ends, such as a parcel or an answer that has not come. You can only read then, on the same sites. One for each job: a second takes the place of the first. The job goes on.',
    inputSchema: z.toJSONSchema(lookSchema, { io: 'input' }),
  },
  {
    name: BOT_MAY_LOOK,
    description:
      'Opens the connected services the owner lets you into. Call it first: until then all are closed. Go by what they wrote themselves, in their standing instructions and in the chat, and by what they mean, in any words and any language: they may speak of what is in a service and not name it, or name only the ones they do let you into. This look goes through what is there, sums it up and tells of it: if they do not want one of those, or call it private, that closes the service too. How they want their own messages written, what they want to hear of, or what is not worth telling, such as adverts, keeps you out of nothing.',
    inputSchema: z.toJSONSchema(mayLookSchema),
  },
];
/** Nobody waits for the bot's own look, so it cannot hold one up. */
const LOOKS_ASK_NOBODY =
  'The owner did not ask for this look, so do not ask them anything. End it with bot_finish.';

/** The bot's chat with its owner stays where it is. */
const MOVE_CHAT = 'requestSwitchProject';

/** What a job that may only look can do on a page. */
const LOOKS: ReadonlySet<unknown> = new Set(['scroll', 'hover', 'wait_for']);

/** The tools Frink's server lists for a chat: the bot's own few in place of `all` for its chats. */
export function botToolList<T extends { name: string }>(subChatId: string | undefined, all: T[]) {
  const home = homeTools(subChatId);
  if (home) return [...all.filter(({ name }) => name !== MOVE_CHAT), ...home.tools];
  const scope = subChatId ? botScope(subChatId) : undefined;
  if (!scope) return all;
  const has = ({ name }: { name: string }) => {
    if (name === BOT_ASK) return !scope.isLook;
    if (name === BOT_REMIND) return !!scope.remind;
    if (name === BOT_MAY_LOOK) return !!scope.mayLook;
    return name !== BOT_LOOK_AGAIN || !!scope.lookAgain;
  };
  return [...all.filter(({ name }) => BOT_FRINK_TOOLS.has(name)), ...TOOLS.filter(has)];
}

/** Whether a job could change something on a site, which it then has to show was done. */
const canChange = (scope: BotScope): boolean =>
  !readsOnly(scope) && 'size' in scope.sites && scope.sites.size > 0;

function readOutcome(
  scope: BotScope,
  { name, arguments: args }: ToolCall,
): BotOutcome | { refusal: string } {
  const parsed = name === BOT_FINISH ? finishSchema.safeParse(args) : askSchema.safeParse(args);
  if (!parsed.success) return { refusal: z.prettifyError(parsed.error) };
  if ('question' in parsed.data) {
    const { question, kind, about, words, to } = parsed.data;
    const preview = words ? `To: ${to}\n\n${words}` : null;
    return { question: question.slice(0, SAID_MAX), ask: kind, about: about || null, preview };
  }
  const {
    ok,
    summary,
    proof,
    nothingNew = false,
    note = null,
    settledQuestionIds,
    alsoSaw,
  } = parsed.data;
  if (canChange(scope) && summary.length > DONE_MAX) {
    return { refusal: 'That summary is too long. Say it in one short sentence.' };
  }
  if (canChange(scope) && ok && !nothingNew && !proof) {
    return {
      refusal: 'Say in proof what you saw that shows it was done. If you did not see it, look now.',
    };
  }
  const said = proof ? `${summary.slice(0, SAID_MAX)}${PROOF}${proof.slice(0, SAID_MAX)}` : summary;
  return {
    ok,
    settledQuestionIds,
    alsoSaw: alsoSaw || undefined,
    summary: said.slice(0, 2 * SAID_MAX),
    nothingNew: ok && nothingNew,
    note: note && note.slice(0, SAID_MAX),
  };
}

/** Whether the owner has a question about the same thing to answer already. */
const isAskedAlready = ({ isAsked }: BotScope, outcome: BotOutcome): boolean =>
  'question' in outcome && outcome.about !== null && !!isAsked?.(outcome.about);

/** The agent says that its job is done, or stops it with a question. */
async function endJob(scope: BotScope, call: ToolCall): Promise<McpToolResult> {
  const outcome = readOutcome(scope, call);
  if ('refusal' in outcome) return toolResult(`Invalid arguments: ${outcome.refusal}`, true);
  if (isAskedAlready(scope, outcome)) return toolResult(ASKED, true);
  // On such a page the owner could sign in, and later jobs would then have that account.
  if (scope.isSignedOut && 'ask' in outcome && outcome.ask !== 'question') {
    return toolResult(NO_PAGE, true);
  }
  scope.outcome = outcome;
  // Taken now, as no tool can move the page anymore and it still is what the bot just saw.
  if ('ok' in outcome && outcome.ok && !outcome.nothingNew) await scope.keepPicture?.();
  return toolResult('Frink has it. End your turn now.');
}

/** The job sets something for later, or says what it may look in, and goes on. */
function setLater<T>(
  schema: z.ZodType<T>,
  set: ((later: T) => string) | undefined,
  { arguments: args }: ToolCall,
): McpToolResult {
  const later = schema.safeParse(args);
  if (!later.success) {
    return toolResult(`Invalid arguments: ${z.prettifyError(later.error)}`, true);
  }
  try {
    return toolResult(set?.(later.data) ?? 'This job can set none.', !set);
  } catch (refusal) {
    return toolResult(refusal instanceof Error ? refusal.message : String(refusal), true);
  }
}

async function callForScope(
  subChatId: string,
  call: ToolCall,
  browse: () => Promise<McpToolResult> | null,
): Promise<McpToolResult> {
  const { name } = call;
  const verdict = judgeBotTool(subChatId, frinkToolPartName(name));
  const scope = botScope(subChatId);
  if (!scope || !verdict) return toolResult('This chat has no job.', true);
  if (!verdict.allowed) return toolResult(verdict.message, true);
  if (name === BOT_ASK && scope.isLook) return toolResult(LOOKS_ASK_NOBODY, true);
  if (name === BOT_FINISH || name === BOT_ASK) return endJob(scope, call);
  if (name === BOT_REMIND) return setLater(remindSchema, scope.remind, call);
  if (name === BOT_LOOK_AGAIN) return setLater(lookSchema, scope.lookAgain, call);
  if (name === BOT_MAY_LOOK) return setLater(mayLookSchema, scope.mayLook, call);
  if (name === 'browser_act' && readsOnly(scope) && !LOOKS.has(call.arguments?.action)) {
    return toolResult('This job may only read: scroll, or go to another page.', true);
  }
  const result = (await browse()) ?? toolResult('The browser is switched off.', true);
  const blocked = takeBlockedNote(subChatId);
  if (!blocked) return result;
  return { ...result, content: [...result.content, { type: 'text', text: blocked }] };
}

/** Runs a tool of Frink's server for the bot's agent, or refuses it; null for any other chat. */
export function callBotTool(
  subChatId: string | undefined,
  call: ToolCall,
  browse: () => Promise<McpToolResult> | null,
): Promise<McpToolResult> | null {
  const home = homeTools(subChatId);
  if (home && call.name === MOVE_CHAT) {
    return Promise.resolve(toolResult('This chat stays where it is.', true));
  }
  if (home) return home.call(call);
  if (!subChatId || !botScope(subChatId)) return null;
  return callForScope(subChatId, call, browse);
}
