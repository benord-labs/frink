import { Users } from 'lucide-react';
import { formatMcpToolName } from '../../../../../shared/lib/mcp-tool-name';
import { TERMINAL_TOOL_PART_STATES } from '../../../../../shared/types/assistant-message';
import { getStringValue, type ToolMeta } from '../tool-registry-shared';

/** The chat row for Frink's `ask_agent`: who the agent asked, and for what. By its full name, as
 * another server may have a tool called the same. */
export const ASK_AGENT_TOOL_ENTRY = {
  'tool-mcp__frink__ask_agent': {
    icon: Users,
    title: (part) => {
      const verb = TERMINAL_TOOL_PART_STATES.has(part.state ?? '') ? 'Asked' : 'Asking';
      return `${verb} ${formatMcpToolName(getStringValue(part.input, 'agent') || 'a helper')}`;
    },
    subtitle: (part) => getStringValue(part.input, 'task'),
    variant: 'simple',
  },
} satisfies Record<string, ToolMeta>;
