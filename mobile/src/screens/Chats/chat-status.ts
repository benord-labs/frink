import {
  CHAT_STATE_WORDS,
  isChatTaskStatus,
  TASK_STATUS_PRIORITY,
  TASK_STATUS_WORDS,
  type ChatTaskStatus,
} from '@frink/shared/lib/chat-status';
import type { MobileChatSummary, MobileOverview } from '@frink/shared/types/remote/mobile';
import { activityStatus, taskStatus } from '../../lib/status';
import type { Tone } from '../../ui/theme';

/** What a chat row says instead of its age. */
export type ChatStatus = { word: string; spoken: string; tone: Tone };
/** What the overview knows of the chats in the list. */
export type ChatSignals = {
  /** What each waiting chat asks, in its own words. */
  waiting: ReadonlyMap<string, string>;
  tasks: ReadonlyMap<string, string>;
};

const state = (key: keyof typeof CHAT_STATE_WORDS) => ({
  word: CHAT_STATE_WORDS[key].label,
  spoken: CHAT_STATE_WORDS[key].ariaLabel,
});
const WAITING: ChatStatus = { ...state('pendingQuestion'), tone: 'attention' };
const PLAN: ChatStatus = { ...state('pendingPlan'), tone: 'info' };
const RUNNING: ChatStatus = { ...state('loading'), tone: 'accent' };

const TASK_LOOK: Record<ChatTaskStatus, Pick<ChatStatus, 'tone'>> = {
  pending: { tone: 'attention' },
  plan_ready: { tone: 'info' },
  running: { tone: 'accent' },
  needs_attention: { tone: 'attention' },
  done: { tone: 'live' },
  failed: { tone: 'danger' },
  cancelled: { tone: 'neutral' },
};

const rank = (status: string) => TASK_STATUS_PRIORITY.get(status) ?? 0;

/** "Run this command?" and the command it is about. A tool's raw input is no help in one line. */
function permissionLine({ title, description }: MobileOverview['permissions'][number]): string {
  const [about = ''] = description.trim().split('\n');
  return about.startsWith('{') ? title : `${title} ${about}`.trim();
}

/** Reads the overview once for the whole list. It carries only the newest queue rows, so an older
 * task's state can be missing. */
export function chatSignals(overview: MobileOverview | undefined): ChatSignals {
  const waiting = new Map<string, string>();
  const tasks = new Map<string, string>();
  for (const permission of overview?.permissions ?? [])
    waiting.set(permission.chatId, permissionLine(permission));
  for (const { chatId, title, questions } of overview?.questions ?? [])
    waiting.set(chatId, questions[0]?.question ?? title);
  for (const { chatId, status } of overview?.queue ?? []) {
    if (!chatId) continue;
    const known = tasks.get(chatId);
    if (known === undefined || rank(status) > rank(known)) tasks.set(chatId, status);
  }
  return { waiting, tasks };
}

/** How much a chat waits for the person: 2 when it stopped halfway to ask or its plan waits for
 * Approve, 1 when its last reply asks something, 0 when it does not wait. */
export function waitRank(chat: MobileChatSummary, { waiting, tasks }: ChatSignals): number {
  if (waiting.has(chat.id) || chat.planOpen || tasks.get(chat.id) === 'plan_ready') return 2;
  return chat.waits ? 1 : 0;
}

function taskLine(status: string): ChatStatus {
  if (isChatTaskStatus(status)) {
    const { shortLabel, ariaLabel } = TASK_STATUS_WORDS[status];
    return { word: shortLabel, spoken: ariaLabel, ...TASK_LOOK[status] };
  }
  const { word } = taskStatus(status);
  return { word, spoken: word, tone: 'neutral' };
}

/** What a chat's row says, or null when only its age is worth a word: what waits for the person
 * comes first, then live work, then how its task ended. With the computer out of reach nobody knows
 * whether work still runs, so those rows say their age. */
export function chatStatus(
  chat: MobileChatSummary,
  signals: ChatSignals,
  isReached = true,
): ChatStatus | null {
  const task = signals.tasks.get(chat.id);
  if (signals.waiting.has(chat.id)) return WAITING;
  if (chat.planOpen || task === 'plan_ready') return PLAN;
  if (chat.waits) return WAITING;
  if (!isReached && (chat.activity !== 'idle' || task === 'running')) return null;
  if (chat.activity === 'running') return RUNNING;
  const parked = activityStatus(chat.activity);
  if (parked) return { word: parked.word, spoken: parked.word, tone: 'neutral' };
  return task === undefined ? null : taskLine(task);
}
