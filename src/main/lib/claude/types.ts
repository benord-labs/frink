import type { ChatArtifactPart } from '../../../shared/types/chat-artifacts';
import type { GoalPartData } from '../../../shared/types/goal';
import type { TaskSignalState } from '../../../shared/types/task-signal';

// AI SDK UIMessageChunk format
export type UIMessageChunk =
  // Message lifecycle
  | { type: 'start'; messageId?: string }
  | { type: 'finish'; messageMetadata?: MessageMetadata }
  | { type: 'start-step' }
  | { type: 'finish-step' }
  // Text streaming
  | { type: 'text-start'; id: string }
  | { type: 'text-delta'; id: string; delta: string }
  | { type: 'text-end'; id: string }
  // Reasoning (Extended Thinking)
  | { type: 'reasoning'; id: string; text: string }
  | { type: 'reasoning-delta'; id: string; delta: string }
  // Tool calls
  | {
      type: 'tool-input-start';
      toolCallId: string;
      toolName: string;
      /** When true, AI SDK skips onToolCall for synthetic/provider-driven tools. */
      providerExecuted?: boolean;
    }
  | { type: 'tool-input-delta'; toolCallId: string; inputTextDelta: string }
  | {
      type: 'tool-input-available';
      toolCallId: string;
      toolName: string;
      input: unknown;
      /** When true, AI SDK skips onToolCall (used for streaming Thinking updates). */
      providerExecuted?: boolean;
    }
  | { type: 'tool-output-available'; toolCallId: string; output: unknown }
  | {
      type: 'tool-output-error';
      toolCallId: string;
      errorText: string;
      /** Set when the tool was denied by Frink permission policy (not generic errors). */
      permissionDenied?: boolean;
    }
  // Error & metadata
  // debugInfo.category classifies an error that ends a turn without a throw (e.g. RATE_LIMIT_SDK);
  // resetsAt is the epoch ms a usage limit resets, perModel when one model's own window set it.
  | {
      type: 'error';
      errorText: string;
      debugInfo?: { category: string; resetsAt?: number; perModel?: boolean };
    }
  | { type: 'auth-error'; errorText: string }
  | {
      type: 'ask-user-question';
      toolUseId: string;
      questions: Array<{
        question: string;
        header: string;
        options: Array<{ label: string; description: string; preview?: string }>;
        multiSelect: boolean;
      }>;
    }
  | { type: 'ask-user-question-timeout'; toolUseId: string }
  | {
      type: 'ask-user-question-result';
      toolUseId: string;
      result: string | { answers: unknown };
    }
  | {
      type: 'task-signal';
      state: TaskSignalState;
      summary: string;
      details?: string;
      verification?: Record<string, unknown>;
      toolUseId: string;
    }
  | { type: 'message-metadata'; messageMetadata: MessageMetadata }
  /**
   * Compaction lifecycle. A `data-` chunk rather than a bespoke type because the AI SDK only
   * materialises a message part for `data-`-prefixed chunks — anything else falls off its stream
   * switch and is dropped without a part, so no card can render.
   *
   * The opening chunk is `transient`: it drives the live affordances but deliberately leaves no
   * part behind, so a run killed mid-compaction cannot strand a card that reads "Compacting…"
   * forever. Only a settled compaction is worth a permanent line in the transcript.
   *
   * The lifecycle lives inside `data` rather than beside it because the SDK upserts a data part by
   * replacing `data` alone, leaving any sibling top-level field frozen at its first value.
   */
  | {
      type: 'data-compact';
      id: string;
      transient?: boolean;
      data: {
        state: 'input-streaming' | 'output-available' | 'output-error';
        /** Only known once the boundary lands; distinguishes a user's `/compact` from an automatic one. */
        trigger?: 'manual' | 'auto';
        /** What compaction replaced the earlier conversation with; seeds a fresh session's history. */
        summary?: string;
        /** The SDK kept some pre-boundary messages verbatim, so the summary alone is not the whole context. */
        partial?: boolean;
      };
    }
  /** Claude's `/goal` state for one turn, upserted by `id` like `data-compact`. */
  | { type: 'data-goal'; id: string; data: GoalPartData }
  | ChatArtifactPart
  // Session initialization (MCP servers, plugins, tools)
  | {
      type: 'session-init';
      tools: string[];
      mcpServers: MCPServer[];
      plugins: { name: string; path: string }[];
      skills: string[];
    }
  /** The provider is retrying a failed model call; live-only, so it leaves no part behind. */
  | { type: 'provider-retry'; text: string };

export type MCPServerStatus = 'connected' | 'failed' | 'pending' | 'needs-auth';

type MCPServerIcon = {
  src: string;
  mimeType?: string;
  sizes?: string[];
  theme?: 'light' | 'dark';
};

export type MCPServer = {
  name: string;
  status: MCPServerStatus;
  serverInfo?: {
    name: string;
    version: string;
    icons?: MCPServerIcon[];
  };
  error?: string;
};

type ModelUsageEntry = {
  inputTokens: number;
  outputTokens: number;
  cacheReadInputTokens: number;
  cacheCreationInputTokens: number;
  costUSD: number;
};

export type MessageMetadata = {
  sessionId?: string;
  sdkMessageUuid?: string; // SDK's message UUID for resumeSessionAt (rollback support)
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  totalCostUsd?: number;
  durationMs?: number;
  /** When the turn began (epoch ms), so its timer keeps counting through background work. */
  startedAt?: number;
  resultSubtype?: string;
  finalTextId?: string;
  /** Tokens in the context window after this turn, and the window's size (composer ring). */
  contextTokens?: number;
  contextWindow?: number;
  /** When the turn's prompt cache goes cold at the latest (epoch ms); unset when no TTL was seen. */
  promptCacheExpiresAt?: number;
  modelUsage?: Record<string, ModelUsageEntry>;
  peerMessage?: { name?: string; body?: string };
};
