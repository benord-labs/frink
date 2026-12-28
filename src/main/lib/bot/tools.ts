import type { CallToolRequest } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { BOT_ASK_KINDS } from '../../../shared/types/bot';
import { frinkToolPartName } from '../../../shared/lib/mcp-tool-name';
import { type McpToolResult, toolResult } from '../mcp/tool-result';
import {
  BOT_ASK,
  BOT_FINISH,
  BOT_FRINK_TOOLS,
  type BotOutcome,
  botScope,
  judgeBotTool,
  takeBlockedNote,
} from './scope';

const SAID_MAX = 1_000;

const finishSchema = z.object({
  ok: z.boolean().describe('True only when you saw that the job was done.'),
  summary: z
    .string()
    .trim()
    .min(1)
    .describe('One or two plain sentences for the owner: what was done, or why it was not.'),
  proof: z
    .string()
    .trim()
    .optional()
    .describe(
      'What you saw that shows it was done: the address of the listing, or the message as it stands in the thread. Needed when ok is true, unless there was nothing to do.',
    ),
  nothingNew: z
    .boolean()
    .optional()
    .describe('True when you looked and there was nothing to do. The owner is then not told.'),
});
const askSchema = z.object({
  question: z
    .string()
    .trim()
    .min(1)
    .describe('What you need from the owner, in one plain question.'),
  kind: z
    .enum(BOT_ASK_KINDS)
    .describe(
      'sign_in for a login, human_check for a CAPTCHA or a code, warning for a notice about the account: the owner deals with those on the page. question for anything they can answer in words.',
    ),
});

type ToolCall = Pick<CallToolRequest['params'], 'name' | 'arguments'>;

const TOOLS = [
  {
    name: BOT_FINISH,
    description: 'Ends the job. Call it once, last, whether or not the job worked.',
    inputSchema: z.toJSONSchema(finishSchema),
  },
  {
    name: BOT_ASK,
    description:
      'Stops the job and asks the owner. Use it when a page shows a login, a CAPTCHA or a warning, or when you cannot go on without them. You carry on once they answer.',
    inputSchema: z.toJSONSchema(askSchema),
  },
];

/** The tools Frink's server lists for a chat: the bot's own few in place of `all` for its chats. */
export function botToolList<T extends { name: string }>(subChatId: string | undefined, all: T[]) {
  if (!subChatId || !botScope(subChatId)) return all;
  return [...all.filter(({ name }) => BOT_FRINK_TOOLS.has(name)), ...TOOLS];
}

function readOutcome({ name, arguments: args }: ToolCall): BotOutcome | { refusal: string } {
  const parsed = name === BOT_FINISH ? finishSchema.safeParse(args) : askSchema.safeParse(args);
  if (!parsed.success) return { refusal: z.prettifyError(parsed.error) };
  if ('question' in parsed.data) {
    const { question, kind } = parsed.data;
    return { question: question.slice(0, SAID_MAX), ask: kind };
  }
  const { ok, summary, proof, nothingNew = false } = parsed.data;
  if (ok && !nothingNew && !proof) {
    return {
      refusal: 'Say in proof what you saw that shows it was done. If you did not see it, look now.',
    };
  }
  const said = proof
    ? `${summary.slice(0, SAID_MAX)}\nProof: ${proof.slice(0, SAID_MAX)}`
    : summary;
  return { ok, summary: said.slice(0, 2 * SAID_MAX), nothingNew: ok && nothingNew };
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
  if (name === BOT_FINISH || name === BOT_ASK) {
    const outcome = readOutcome(call);
    if ('refusal' in outcome) return toolResult(`Invalid arguments: ${outcome.refusal}`, true);
    scope.outcome = outcome;
    return toolResult('Frink has it. End your turn now.');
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
  if (!subChatId || !botScope(subChatId)) return null;
  return callForScope(subChatId, call, browse);
}
