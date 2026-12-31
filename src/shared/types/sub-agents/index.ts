import { z } from 'zod';
import type { AiProviderId } from '../../lib/ai-providers';

/** What the database keeps. `cut_off`: Frink closed in the middle of the job. */
export const SUB_AGENT_SAVED_STATES = ['working', 'done', 'failed', 'stopped', 'cut_off'] as const;
export type SubAgentSavedState = (typeof SUB_AGENT_SAVED_STATES)[number];

/** What a sub-agent of the bot may do with a message to somebody: only write it, send it once the owner
 * saw the exact words and said yes, or send it. */
export const SUB_AGENT_SENDING = ['draft', 'show', 'send'] as const;
export type SubAgentSending = (typeof SUB_AGENT_SENDING)[number];

/** `needs_permission` is `working` while a request of it waits for the owner. Never saved. */
export const SUB_AGENT_STATES = [...SUB_AGENT_SAVED_STATES, 'needs_permission'] as const;
export type SubAgentState = (typeof SUB_AGENT_STATES)[number];

/** The message `source` of what an agent writes to a sub-agent, and of a sub-agent's news to its
 * parent: never the owner's words. */
export const SUB_AGENT_SOURCE = 'sub-agent' as const;

/** What `ask_agent` hands back beside its state, kept in the saved step so its card can open the
 * sub-agent. `agent` is a provider id; `model` is null on the provider's own default. */
export const subAgentLinkSchema = z.object({
  id: z.string().min(1),
  chatId: z.string().min(1),
  agent: z.string().min(1),
  model: z.string().nullable().catch(null),
  title: z.string(),
});
export type SubAgentLink = z.infer<typeof subAgentLinkSchema>;

/** The metadata of the message that wakes a parent, shown as one small line, such as "Codex
 * finished: Clean desk photo". */
export const subAgentWakeSchema = z.object({
  source: z.literal(SUB_AGENT_SOURCE),
  subAgent: subAgentLinkSchema.extend({ state: z.enum(SUB_AGENT_STATES) }),
});
export type SubAgentWake = z.infer<typeof subAgentWakeSchema>;

/** The metadata of the message that gives a sub-agent a job. `job` is what the agent wrote, which its
 * chat shows in place of the text, as that begins with Frink's own instructions. */
export const subAgentJobSchema = z.object({
  source: z.literal(SUB_AGENT_SOURCE),
  job: z.string().min(1),
});

/** What a message may carry of either, beside its `source`. */
export type SubAgentMetadata = Partial<
  Omit<SubAgentWake & z.infer<typeof subAgentJobSchema>, 'source'>
> & {
  /** The owner's yes to a message that this turn may go back to and send. */
  yesTo?: string;
};

/** A sub-agent as the app shows it. Times are epoch ms. */
export type SubAgentView = SubAgentLink & {
  subChatId: string;
  parentChatId: string;
  parentSubChatId: string;
  state: SubAgentState;
  problem: string | null;
  startedAt: number;
  endedAt: number | null;
};

/** The chat a sub-agent works for; `isBot` when it is Pip's own, which has a view of its own. */
export type SubAgentParentView = { parentChatId: string; parentName: string; isBot: boolean };

/** Told to every window when a sub-agent starts, ends, or begins or stops waiting for a yes. */
export const SUB_AGENTS_CHANGED = 'sub-agents:changed';
export type SubAgentsChangedPayload = { chatId: string; parentChatId: string };

/** A new job, once the tools have checked it: a provider that is signed in and a model it has.
 * `files` are real paths the parent may read. */
export type SubAgentJob = {
  task: string;
  agent: AiProviderId;
  model: string | null;
  title: string | null;
  files: string[];
  /** Only from Pip's own chat; null works where the parent works. */
  projectId: string | null;
  /** Only from Pip's own chat. */
  sending: SubAgentSending | null;
};

export type SubAgentFollowUp = Pick<SubAgentJob, 'task' | 'files' | 'sending'> & { id: string };

/** What `check_agent` hands back. `pictures` and `files` are full paths. */
export type SubAgentReading = {
  state: SubAgentState;
  answer: string;
  pictures: string[];
  files: string[];
  problem: string | null;
  /** The pictures are already in the parent's chat. */
  picturesShown: boolean;
  /** A card of it waits for the owner, also after its turn: a message to be sent. */
  isAsking: boolean;
};

export const SUB_AGENT_FILES_MAX = 5;
export const SUB_AGENT_WAIT_MAX_S = 45;
