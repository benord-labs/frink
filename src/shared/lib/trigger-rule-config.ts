import { getTriggerConfigRecord, type TriggerContext } from '../types/trigger-context';
import type { TaskResultRecord } from '../types/task-result';
import { TRIGGER_START_MODES, type TriggerStartMode } from '../types/trigger-context';

type RawTriggerConfig = TriggerContext['_config'] | TaskResultRecord;

// Mirrors ChatMode ('agent'|'plan'|'debug'). Kept as a local literal (not an import from
// src/shared/types/chat-mode) so the vercel `_shared` sync stays self-contained.
export type ChatStartMode = 'agent' | 'plan' | 'debug';

function readConfigStartMode(config: RawTriggerConfig | undefined): TriggerStartMode | undefined {
  if (!config || typeof config !== 'object') return undefined;
  const configRecord = config as Record<string, unknown>;
  const rawMode = configRecord.startMode ?? configRecord.start_mode;
  if (typeof rawMode !== 'string') return undefined;
  return TRIGGER_START_MODES.includes(rawMode as TriggerStartMode)
    ? (rawMode as TriggerStartMode)
    : undefined;
}

function readConfiguredModel(config: RawTriggerConfig | undefined): string | undefined {
  if (!config || typeof config !== 'object') return undefined;
  const configRecord = config as Record<string, unknown>;
  // Prefer camelCase for typed config, but keep snake_case fallback for legacy payloads.
  const rawModel =
    typeof configRecord.model === 'string'
      ? configRecord.model
      : typeof configRecord.configured_model === 'string'
        ? configRecord.configured_model
        : undefined;
  if (typeof rawModel !== 'string') return undefined;
  const trimmed = rawModel.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function readConfigStartInWorktree(config: RawTriggerConfig | undefined): boolean | undefined {
  if (!config || typeof config !== 'object') return undefined;
  const configRecord = config as Record<string, unknown>;
  const rawValue = configRecord.startInWorktree ?? configRecord.start_in_worktree;
  return typeof rawValue === 'boolean' ? rawValue : undefined;
}

function readConfigSkipReview(config: RawTriggerConfig | undefined): boolean | undefined {
  if (!config || typeof config !== 'object') return undefined;
  const configRecord = config as Record<string, unknown>;
  const rawValue = configRecord.skipReview ?? configRecord.skip_review;
  return typeof rawValue === 'boolean' ? rawValue : undefined;
}

export function resolveTaskExecutionMetadata(config: RawTriggerConfig | undefined): {
  startMode: TriggerStartMode;
  skipReview: boolean;
  configuredModel?: string;
} {
  const startMode = readConfigStartMode(config) ?? 'execute';
  const configuredModel = readConfiguredModel(config);
  // An explicit `_config.skipReview` (set by a flow agent node's autoApprove) wins over the derived
  // default. Default: only plan mode pauses for review; execute/debug auto-complete.
  const explicitSkipReview = readConfigSkipReview(config);
  return {
    startMode,
    skipReview: explicitSkipReview ?? startMode !== 'plan',
    ...(configuredModel ? { configuredModel } : {}),
  };
}

export function toChatMode(startMode: TriggerStartMode): ChatStartMode {
  return startMode === 'plan' ? 'plan' : startMode === 'debug' ? 'debug' : 'agent';
}

export function resolveTaskStartInWorktreeFromConfig(
  config: RawTriggerConfig | undefined,
  projectId: string | null | undefined,
): boolean {
  return readConfigStartInWorktree(config) ?? Boolean(projectId);
}

/**
 * Extracts `_config` from any trigger_context shape without requiring the full TriggerContext.
 * Used for flow-originated tasks (manual, schedule, post_task triggers) where trigger_context
 * is a minimal object like `{ _frinkTrigger: 'schedule_trigger', _config: { ... } }`.
 */
export function extractRawTriggerConfig(
  triggerContext: TaskResultRecord | null | undefined,
): TaskResultRecord | undefined {
  return getTriggerConfigRecord(triggerContext);
}
