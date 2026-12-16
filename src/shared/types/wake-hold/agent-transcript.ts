/** One agent's own steps, read from the transcript file the CLI writes for it. */

export type AgentTranscriptEntry =
  | { kind: 'text'; id: string; text: string }
  /** A message the agent was sent: its brief, or a later one from the main agent or the user. */
  | { kind: 'user'; id: string; text: string }
  | { kind: 'tool'; id: string; name: string; input: Record<string, string> }
  | { kind: 'tool-result'; id: string; output: string; isError: boolean };

export type AgentTranscript =
  | {
      ok: true;
      entries: AgentTranscriptEntry[];
      /** Earlier steps were left out: only the end of a long transcript is read. */
      truncatedHead: boolean;
    }
  | { ok: false; reason: 'not-found' | 'unreadable' };
