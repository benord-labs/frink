import { frinkToolPartName } from '../../../../../shared/lib/mcp-tool-name';
import { readSubAgentLink } from '../../../../../shared/lib/sub-agent-result';
import { subAgentName } from '../../../../../shared/lib/sub-agent-words';
import type { MobileMessage } from '../../../../../shared/types/remote/mobile';
import type { MobileAgent } from '../../../../../shared/types/remote/mobile-agent';
import {
  subAgentJobSchema,
  type SubAgentView,
  subAgentWakeSchema,
} from '../../../../../shared/types/sub-agents';
import { listSubAgents } from '../../../sub-agents/view';
import { record } from '../context';
import { problemForPhone } from './problem';

const ASK_AGENT = frinkToolPartName('ask_agent');

/** What is read of a saved step and a saved message; each field is checked where it is read. */
type SavedStep = { output?: unknown };
type SavedMessage = { metadata?: unknown; parts?: unknown };

/** The sub-agents one tab started, by the chat each of them is. */
export type AgentsByChat = ReadonlyMap<string, SubAgentView>;

export async function readAgentsOf(subChatId: string): Promise<AgentsByChat> {
  return new Map((await listSubAgents(subChatId)).map((view) => [view.chatId, view]));
}

const forPhone = (view: SubAgentView): MobileAgent => {
  const { chatId, subChatId, title, agent, state, problem } = view;
  const known = { chatId, subChatId, title, agent, provider: subAgentName(agent), state };
  return problem ? { ...known, problem: problemForPhone(problem) } : known;
};

/** The sub-agent an `ask_agent` step started or wrote to, as it stands now. None for any other step,
 * and once its chat is deleted, as there is nothing left to open. */
export function agentOfStep(
  toolName: string,
  { output }: SavedStep,
  agents: AgentsByChat,
): MobileAgent | undefined {
  if (toolName !== ASK_AGENT || !agents.size) return undefined;
  const view = agents.get(readSubAgentLink(output)?.chatId ?? '');
  return view && forPhone(view);
}

/** The parts of a saved message, for a job given to a sub-agent without Frink's instructions. */
export function partsWithoutFrame({ metadata, parts: saved }: SavedMessage) {
  const parts = (Array.isArray(saved) ? saved : []).map(record);
  const job = subAgentJobSchema.safeParse(metadata).data?.job;
  if (job === undefined) return parts;
  return parts.map((part) => (part.type === 'text' ? { ...part, text: job } : part));
}

/** News of a sub-agent as one step, which an older phone shows as a quiet line; null once its chat is
 * deleted, and undefined for any other message. */
export function projectAgentNews(
  id: string,
  { metadata }: SavedMessage,
  agents: AgentsByChat | undefined,
): MobileMessage | null | undefined {
  const news = subAgentWakeSchema.safeParse(metadata).data?.subAgent;
  if (!news) return undefined;
  const view = agents?.get(news.chatId);
  if (!view) return null;
  const agent = { ...forPhone(view), state: news.state, isNews: true };
  return {
    id,
    role: 'assistant',
    text: '',
    parts: [{ type: 'tool', id, name: ASK_AGENT, state: 'completed', agent }],
  };
}
