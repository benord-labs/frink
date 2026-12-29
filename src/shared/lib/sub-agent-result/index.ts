import { type SubAgentLink, subAgentLinkSchema } from '../../types/sub-agents';
import { unwrapMcpOutput } from '../mcp-output';

/** The sub-agent a saved `ask_agent` step started or wrote to, whatever provider ran the step. Null
 * while it runs, when it was refused, and for a step from before sub-agents were chats. */
export function readSubAgentLink<Output>(output: Output): SubAgentLink | null {
  return subAgentLinkSchema.safeParse(unwrapMcpOutput(output)).data ?? null;
}
