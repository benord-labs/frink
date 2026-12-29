import { z } from 'zod';
import type { AgentRuntime } from '../../../../shared/lib/ai-providers';

export const ASK_AGENT = 'ask_agent';

/** The providers a helper can run on, each named as the runtime it is. */
const HELPERS = ['codex'] as const satisfies readonly AgentRuntime[];

export const askAgentSchema = z.strictObject({
  agent: z.enum(HELPERS).describe('Who to ask. codex: OpenAI Codex, which can make pictures.'),
  task: z
    .string()
    .trim()
    .min(1)
    .max(20_000)
    .describe(
      'The whole job in plain words. Of this chat, the helper sees only this and the files.',
    ),
  files: z
    .array(z.string().min(1))
    .max(5)
    .optional()
    .describe(
      'Full paths of the pictures or text files it needs, at most 5. For a picture the user sent, use the path given with their message.',
    ),
});

export const ASK_AGENT_TOOL = {
  name: ASK_AGENT,
  description: [
    'Hand one job to a helper on another AI provider and wait for its answer, usually 1 to 4 minutes. Use it to make or edit a picture when you cannot do that yourself, or for a second opinion.',
    'The helper starts with no history. Of this chat it sees only `task` and `files`, so say everything it needs. It cannot run commands, change files or use your tools. The files you pass are never changed: an edited picture is a new file.',
    'A picture edited from a real item must keep its real condition: say in the task to keep every mark, crack and colour as it is, unless the owner asked for something else that is not misleading. Look at the result before you use it.',
    "Returns the helper's `answer` and the full paths of its `pictures`, which browser_act can upload. Each picture is also shown in the chat, unless the result says it could not be.",
  ].join('\n'),
  inputSchema: z.toJSONSchema(askAgentSchema, { io: 'input' }),
};

/** One line for the server's instructions, so the agent knows of the tool before it looks. */
export const ASK_AGENT_HINT =
  'If you cannot make or edit pictures yourself, ask_agent can: it hands the job to a helper on another AI provider.';

/** Whether a chat on `runtime` has anyone else to ask. */
export function hasHelper(runtime: AgentRuntime | undefined): boolean {
  return HELPERS.some((helper) => helper !== runtime);
}
