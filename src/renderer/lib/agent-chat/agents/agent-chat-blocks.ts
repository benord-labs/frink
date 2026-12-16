/** An agent's transcript as the blocks of a chat: the messages it was sent, what it said, and its
 * tool steps folded between, the way the main chat shows its own. */

import type { AgentActivityStep } from '../../../../shared/types/wake-hold/agent-activity';
import type { AgentTranscriptEntry } from '../../../../shared/types/wake-hold/agent-transcript';

export type ChatStep = AgentActivityStep & { id: string; output?: string; isError?: boolean };

export type ChatBlock =
  | { kind: 'user'; id: string; text: string }
  | { kind: 'text'; id: string; text: string }
  | { kind: 'steps'; id: string; steps: ChatStep[] };

/** Consecutive tool calls share one block, each joined with its result. */
export function chatBlocks(entries: readonly AgentTranscriptEntry[]): ChatBlock[] {
  const blocks: ChatBlock[] = [];
  const steps = new Map<string, ChatStep>();
  for (const entry of entries) {
    if (entry.kind === 'tool-result') {
      const step = steps.get(entry.id);
      if (step) Object.assign(step, { output: entry.output, isError: entry.isError });
      continue;
    }
    if (entry.kind !== 'tool') {
      blocks.push({ kind: entry.kind, id: entry.id, text: entry.text });
      continue;
    }
    const step: ChatStep = { id: entry.id, name: entry.name, input: entry.input };
    steps.set(entry.id, step);
    const last = blocks.at(-1);
    if (last?.kind === 'steps') last.steps.push(step);
    else blocks.push({ kind: 'steps', id: entry.id, steps: [step] });
  }
  return blocks;
}
