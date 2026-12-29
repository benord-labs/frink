/** How a chat list names the state of a chat's task: in full, on a row, and read aloud. */
export const TASK_STATUS_WORDS = {
  pending: { label: 'Queued', shortLabel: 'Queue', ariaLabel: 'Task queued' },
  plan_ready: { label: 'Plan ready', shortLabel: 'Plan', ariaLabel: 'Plan awaiting approval' },
  running: { label: 'Running', shortLabel: 'Running', ariaLabel: 'Task running' },
  needs_attention: {
    label: 'Needs attention',
    shortLabel: 'Attention',
    ariaLabel: 'Task needs attention',
  },
  done: { label: 'Ready for review', shortLabel: 'Review', ariaLabel: 'Task ready for review' },
  failed: { label: 'Failed', shortLabel: 'Fail', ariaLabel: 'Task failed' },
  cancelled: { label: 'Cancelled', shortLabel: 'Cancelled', ariaLabel: 'Flow run cancelled' },
};
export type ChatTaskStatus = keyof typeof TASK_STATUS_WORDS;

/** Whether chat lists have words for this status; a newer computer may send others. */
export const isChatTaskStatus = (status: string): status is ChatTaskStatus =>
  Object.hasOwn(TASK_STATUS_WORDS, status);

/** Which task a chat with several is named after: the highest wins. */
export const TASK_STATUS_PRIORITY: ReadonlyMap<string, number> = new Map<ChatTaskStatus, number>([
  ['needs_attention', 5],
  ['failed', 4],
  ['done', 3],
  ['plan_ready', 3],
  ['cancelled', 3],
  ['running', 2],
  ['pending', 1],
]);

/** The states a chat has of its own, without a task. */
export const CHAT_STATE_WORDS = {
  loading: { label: 'Running', ariaLabel: 'Agent is running' },
  pendingQuestion: { label: 'Waiting', ariaLabel: 'Waiting for your response' },
  pendingPlan: { label: 'Plan', ariaLabel: 'Plan awaiting approval' },
  unseenChanges: { label: 'Updated', ariaLabel: 'Has unseen changes' },
};

/** The group of chats without a project. */
export const GENERAL_CHATS = 'General Chats';
/** In a project that has none. */
export const NO_CHATS = 'No chats yet';
