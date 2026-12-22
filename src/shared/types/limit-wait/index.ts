import { z } from 'zod';
import type { AiProviderId } from '../../lib/ai-providers';

/** `waiting`: Frink carries on by itself at `resumeAt`. `off`: the person or the setting turned it
 * off. `unknown`: no reset time. `stopped`: the tries ran out. `moved`: now on another login. */
type LimitWaitState = 'waiting' | 'off' | 'unknown' | 'stopped' | 'moved';

/** Continue resumes a session that answered; Retry re-sends a prompt that was never answered. */
export type LimitRecoveryKind = 'continue' | 'retry';

/** A chat tab stopped at its AI plan's usage limit. */
export type LimitWait = {
  chatId: string;
  subChatId: string;
  provider: AiProviderId;
  state: LimitWaitState;
  kind: LimitRecoveryKind;
  resetsAt: number | null;
  resumeAt: number | null;
  /** Frink is holding the computer awake until `resumeAt`. */
  keepsAwake: boolean;
};

/** Automatic carry-ons in a row with no turn getting through, before Frink stops trying. */
export const MAX_AUTO_CARRY_ONS = 3;

export const LIMIT_WAITS_CHANGED = 'limit-waits:changed';

/** A Retry carry-on re-sent `promptId` in place of its failed reply; `at` is when Frink did it by
 * itself, null for a click. */
const RetriedPrompt = z.object({
  promptId: z.string(),
  dropMessageId: z.string(),
  at: z.number().nullable(),
});
export type RetriedPrompt = z.infer<typeof RetriedPrompt>;

export const LimitWaitsChangedPayload = z.object({
  subChatId: z.string().optional(),
  carriedOn: z.object({ retry: RetriedPrompt.optional() }).optional(),
});
export type LimitWaitsChangedPayload = z.infer<typeof LimitWaitsChangedPayload>;
