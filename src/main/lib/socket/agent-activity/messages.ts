/** The user's messages to one running agent reach it directly: a hook after its next tool call, or
 * on its attempt to finish, hands them over as context it reads before its next step. */

import type { HookCallback } from '@anthropic-ai/claude-agent-sdk';
import { takeAgentMessages } from './record';

/** Opens each message Frink hands an agent, so its transcript can tell the user's words apart. */
const MESSAGE_PREFIX = 'The person you are working for sent you this message through Frink:';

export function formatAgentMessages(texts: readonly string[]): string {
  return texts.map((text) => `${MESSAGE_PREFIX}\n\n${text}`).join('\n\n');
}

/** The user's messages inside one piece of hook context; none when it is anyone else's. */
export function agentMessagesIn(context: string): string[] {
  if (!context.startsWith(MESSAGE_PREFIX)) return [];
  return context
    .split(MESSAGE_PREFIX)
    .map((text) => text.trim())
    .filter(Boolean);
}

/** Events after which an agent reads what a hook hands it: a step that worked, one that failed,
 * and its own attempt to finish. */
type ReadAfter = 'PostToolUse' | 'PostToolUseFailure' | 'SubagentStop';
const READ_AFTER: ReadonlySet<string> = new Set<ReadAfter>([
  'PostToolUse',
  'PostToolUseFailure',
  'SubagentStop',
]);

function readsAfter(event: string): event is ReadAfter {
  return READ_AFTER.has(event);
}

/** The main agent's own hooks carry no agent id, so they never take anything. */
export function agentMessageHook(subChatId: string): HookCallback {
  return async (input) => {
    const event = input.hook_event_name;
    if (!readsAfter(event) || !input.agent_id) return {};
    const texts = takeAgentMessages(subChatId, input.agent_id);
    if (texts.length === 0) return {};
    return {
      hookSpecificOutput: { hookEventName: event, additionalContext: formatAgentMessages(texts) },
    };
  };
}
