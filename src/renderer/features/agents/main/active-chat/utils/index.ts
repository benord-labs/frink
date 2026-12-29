/**
 * Utility functions for active chat
 */

import type { MessagePart } from '../../../stores/message-store';

export { isExecutionLevelFailure } from './execution-error-classification';
// Message helpers
export { copyMessageContent, getAnswerText, hasUnapprovedPlan } from './message-helpers';
export { resolveAutoCompletionAction } from './task-completion-policy';
export {
  clearFlowRunEndedErrorSignal,
  createTaskExecutionErrorSignal,
} from './task-execution-error-signal';
export { getTaskRefetchInterval, invalidateTaskQueries } from './task-query';
export {
  accountGateRefetchInterval,
  ACCOUNT_NOT_READY_TOAST_MESSAGE_SEND,
  ACCOUNT_NOT_READY_TOAST_MESSAGE_START_CHAT,
  showAccountNotReadyToast,
  type UnauthAccountForSend,
} from './toasts';

/**
 * Get the ID of the first sub-chat by creation date
 */
export const getFirstSubChatId = (
  subChats: Array<{ id: string; createdAt?: Date | string | null }> | undefined,
): string | null => {
  if (!subChats?.length) return null;
  const sorted = [...subChats].sort(
    (a, b) =>
      (a.createdAt ? new Date(a.createdAt).getTime() : 0) -
      (b.createdAt ? new Date(b.createdAt).getTime() : 0),
  );
  return sorted[0]?.id ?? null;
};

/** Read-only lookups that get grouped when run together. Exploring needs 3+; task tools group at 1. */
const EXPLORING_TOOLS = new Set([
  'tool-Read',
  'tool-Grep',
  'tool-Glob',
  'tool-WebSearch',
  'tool-WebFetch',
]);

const TASK_TOOLS = new Set(['tool-TaskCreate', 'tool-TaskUpdate', 'tool-TaskGet', 'tool-TaskList']);

export type ExploringGroup = { type: 'exploring-group'; parts: MessagePart[] };
export type TaskGroup = { type: 'task-group'; parts: MessagePart[] };

export function isExploringGroup(part: MessagePart | ExploringGroup): part is ExploringGroup {
  return part.type === 'exploring-group';
}

export function isTaskGroup(part: MessagePart | TaskGroup | ExploringGroup): part is TaskGroup {
  return part.type === 'task-group';
}

/** Group runs of 3+ consecutive exploring tools; shorter runs stay as individual parts. */
export function groupExploringTools(
  parts: MessagePart[],
  nestedToolIds: Set<string>,
): Array<MessagePart | ExploringGroup> {
  const result: Array<MessagePart | ExploringGroup> = [];
  let currentGroup: MessagePart[] = [];

  const flush = () => {
    if (currentGroup.length >= 3) result.push({ type: 'exploring-group', parts: currentGroup });
    else result.push(...currentGroup);
    currentGroup = [];
  };

  for (const part of parts) {
    // Nested tools render inside their parent card, so they never join a group.
    const isNested = part.toolCallId && nestedToolIds.has(part.toolCallId);
    if (EXPLORING_TOOLS.has(part.type) && !isNested) {
      currentGroup.push(part);
    } else {
      flush();
      result.push(part);
    }
  }
  flush();
  return result;
}

/** Same shape, threshold 1 — a lone task tool still renders as its own group card. */
export function groupTaskTools(
  parts: MessagePart[],
  nestedToolIds: Set<string>,
): Array<MessagePart | TaskGroup> {
  const result: Array<MessagePart | TaskGroup> = [];
  let currentGroup: MessagePart[] = [];

  const flush = () => {
    if (currentGroup.length >= 1) result.push({ type: 'task-group', parts: currentGroup });
    currentGroup = [];
  };

  for (const part of parts) {
    const isNested = part.toolCallId && nestedToolIds.has(part.toolCallId);
    if (TASK_TOOLS.has(part.type) && !isNested) {
      currentGroup.push(part);
    } else {
      flush();
      result.push(part);
    }
  }
  flush();
  return result;
}
