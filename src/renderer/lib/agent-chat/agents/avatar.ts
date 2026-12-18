/** Which items of the agent tabs wear an avatar, and who each one is, so an agent looks the same in
 * its row, its view and its card in the chat. Workflows and commands wear none. */

import type { AgentActivity } from '../../../../shared/types/wake-hold/agent-activity';

export function hasAvatar({ kind }: AgentActivity): boolean {
  return kind === 'agent' || kind === 'workflow-agent';
}

/** Its launching tool call, which the chat card knows too; a workflow agent's place in its
 * workflow, which the agent that takes over that place keeps. */
export function avatarSeed(entry: AgentActivity): string {
  const { kind, parentId, memberIndex } = entry;
  if (kind === 'workflow-agent' && memberIndex !== undefined) return `${parentId}#${memberIndex}`;
  return entry.toolCallId ?? entry.id;
}
