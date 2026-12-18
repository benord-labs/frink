/** One agent's transcript as chat messages, built from the file the CLI writes for it. */

import type { AssistantPartsState } from '../../lib/assistant-parts';

/** A part exactly as the main chat's own reducer builds it. */
export type AgentTranscriptPart = AssistantPartsState['parts'][number];

/** A message the agent was sent (its brief, or a later one), or its work until the next one.
 * `omittedSteps` counts a stretch's earliest steps left out to keep a long transcript readable. */
export type AgentTranscriptMessage = {
  id: string;
  role: 'user' | 'assistant';
  parts: AgentTranscriptPart[];
  metadata?: { durationMs?: number; omittedSteps?: number };
};

export type AgentTranscript =
  | { ok: true; messages: AgentTranscriptMessage[] }
  | { ok: false; reason: 'not-found' | 'unreadable' };
