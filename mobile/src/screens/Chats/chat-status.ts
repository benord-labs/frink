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

/** What a chat row says besides its age. `mark` tells states apart without colour. */
export type ChatStatus = { word: string; spoken: string; tone: Tone; mark?: 'dot' | 'plan' };
/** What the overview knows of the chats in the list. */
type ChatSignals = { waiting: ReadonlySet<string>; tasks: ReadonlyMap<string, string> };

const state = (key: keyof typeof CHAT_STATE_WORDS) => ({
  word: CHAT_STATE_WORDS[key].label,
  spoken: CHAT_STATE_WORDS[key].ariaLabel,
});
const WAITING: ChatStatus = { ...state('pendingQuestion'), tone: 'attention', mark: 'dot' };
const PLAN: ChatStatus = { ...state('pendingPlan'), tone: 'info', mark: 'plan' };
const RUNNING: ChatStatus = { ...state('loading'), tone: 'accent', mark: 'dot' };

const TASK_LOOK: Record<ChatTaskStatus, Pick<ChatStatus, 'tone' | 'mark'>> = {
  pending: { tone: 'attention', mark: 'dot' },
  plan_ready: { tone: 'info', mark: 'plan' },
  running: { tone: 'accent', mark: 'dot' },
  needs_attention: { tone: 'attention', mark: 'dot' },
  done: { tone: 'live', mark: 'dot' },
  failed: { tone: 'danger', mark: 'dot' },
  cancelled: { tone: 'neutral', mark: 'dot' },
};

const rank = (status: string) => TASK_STATUS_PRIORITY.get(status) ?? 0;

/** Reads the overview once for the whole list. It carries only the newest queue rows, so an older
 * task's state can be missing. */
export function chatSignals(overview: MobileOverview | undefined): ChatSignals {
  const waiting = new Set<string>();
  const tasks = new Map<string, string>();
  for (const { chatId } of [...(overview?.questions ?? []), ...(overview?.permissions ?? [])])
    waiting.add(chatId);
  for (const { chatId, status } of overview?.queue ?? []) {
    if (!chatId) continue;
    const known = tasks.get(chatId);
    if (known === undefined || rank(status) > rank(known)) tasks.set(chatId, status);
  }
  return { waiting, tasks };
}

function taskLine(status: string): ChatStatus {
  if (isChatTaskStatus(status)) {
    const { shortLabel, ariaLabel } = TASK_STATUS_WORDS[status];
    return { word: shortLabel, spoken: ariaLabel, ...TASK_LOOK[status] };
  }
  const { word } = taskStatus(status);
  return { word, spoken: word, tone: 'neutral', mark: 'dot' };
}

/** What a chat's row says, or null when only its age is worth a word: what waits for the person
 * comes first, then live work, then how its task ended. */
export function chatStatus(chat: MobileChatSummary, signals: ChatSignals): ChatStatus | null {
  const task = signals.tasks.get(chat.id);
  if (signals.waiting.has(chat.id)) return WAITING;
  if (chat.planOpen || task === 'plan_ready') return PLAN;
  if (chat.activity === 'running') return RUNNING;
  const parked = activityStatus(chat.activity);
  if (parked) return { word: parked.word, spoken: parked.word, tone: 'neutral' };
  return task === undefined ? null : taskLine(task);
}
