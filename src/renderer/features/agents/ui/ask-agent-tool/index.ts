import { Users } from 'lucide-react';
import { frinkToolPartName } from '../../../../../shared/lib/mcp-tool-name';
import { readSubAgentLink } from '../../../../../shared/lib/sub-agent-result';
import { subAgentName } from '../../../../../shared/lib/sub-agent-words';
import { TERMINAL_TOOL_PART_STATES } from '../../../../../shared/types/assistant-message';
import type { SubAgentLink } from '../../../../../shared/types/sub-agents';
import type { MessagePart } from '../../stores/message-store';
import { getStringValue, type ToolMeta } from '../tool-registry-shared';

const ASK_AGENT_PART = `tool-${frinkToolPartName('ask_agent')}`;

/** The sub-agent an `ask_agent` step started or wrote to, which gets a card of its own. Null for any
 * other step, and for one that is under way or was refused, which stays a row. */
export function subAgentOfStep({ type, output, result }: MessagePart): SubAgentLink | null {
  return type === ASK_AGENT_PART ? readSubAgentLink(output ?? result) : null;
}

const isOver = ({ state }: MessagePart): boolean => TERMINAL_TOOL_PART_STATES.has(state ?? '');

function askTitle(part: MessagePart): string {
  const agent = getStringValue(part.input, 'agent');
  const who = agent ? subAgentName(agent) : 'a sub-agent';
  if (part.state === 'output-error') return `Couldn’t ask ${who}`;
  return `${isOver(part) ? 'Asked' : 'Asking'} ${who}`;
}

const row = (going: string, over: string): ToolMeta => ({
  icon: Users,
  title: (part) => (isOver(part) ? over : going),
  variant: 'simple',
});

/** The chat rows for Frink's sub-agent tools and its list of the other chats. By their full names, as
 * another server may have a tool called the same. */
export const ASK_AGENT_TOOL_ENTRY = {
  [ASK_AGENT_PART]: {
    icon: Users,
    title: askTitle,
    subtitle: ({ input }) => getStringValue(input, 'title') || getStringValue(input, 'task'),
    variant: 'simple',
  },
  [`tool-${frinkToolPartName('list_agents')}`]: row('Looking for help', 'Looked for help'),
  [`tool-${frinkToolPartName('check_agent')}`]: row(
    'Checking on a sub-agent',
    'Checked on a sub-agent',
  ),
  [`tool-${frinkToolPartName('stop_agent')}`]: row('Stopping a sub-agent', 'Stopped a sub-agent'),
  [`tool-${frinkToolPartName('list_chats')}`]: row(
    'Looking at your other chats',
    'Looked at your other chats',
  ),
} satisfies Record<string, ToolMeta>;
