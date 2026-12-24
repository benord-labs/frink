import { Clock, Play, X } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { limitWaitCopy } from '../../../../../shared/lib/limit-wait';
import type { LimitWait } from '../../../../../shared/types/limit-wait';
import { trpc } from '../../../../lib/trpc';
import { isMacOS } from '../../../../lib/utils/platform';
import { RetryActionButton } from '../../main/active-chat/components/RetryActionButton';
import { ContinueAfterUsageLimit, isLoginRemoved } from '../account-indicator';

const NOW_TOOLTIP: Record<LimitWait['kind'], string> = {
  continue: "Carries on straight away. If the limit hasn't reset yet, it stops again.",
  retry: "Sends your message again now. If the limit hasn't reset yet, it stops again.",
};

/** Now, moved on when the wait's next time passes, so the line changes without a ticking clock.
 * New times start a fresh clock, so a moved wait never shows the old one. */
function useNowUntil(times: Array<number | null>): number {
  const [now, setNow] = useState(Date.now);
  const key = times.join();
  const [clockFor, setClockFor] = useState(key);
  if (clockFor !== key) {
    setClockFor(key);
    setNow(Date.now);
  }
  // Midnight too: "tomorrow at 9:00 AM" becomes "at 9:00 AM" when the day turns.
  const midnight = new Date(now).setHours(24, 0, 0, 0);
  const next = Math.min(midnight, ...times.filter((at): at is number => at !== null && at > now));
  useEffect(() => {
    const delay = next - now;
    // Never earlier than planned, so a timer that fires a little early still moves the line on.
    const timer = setTimeout(() => setNow(Math.max(Date.now(), now + delay)), delay);
    return () => clearTimeout(timer);
  }, [next, now]);
  return now;
}

/** The row's choices. The one recovery button keeps its kind (only Continue reads "Carry on now"),
 * and is gone once the chat's login is: that send would drop the failed reply, then fail. */
function LimitWaitActions({ chatId, wait, now }: { chatId: string; wait: LimitWait; now: number }) {
  const onError = (error: { message: string }) => toast.error(error.message);
  const carryOnNow = trpc.limitWaits.carryOnNow.useMutation({ onError });
  const setArmed = trpc.limitWaits.setArmed.useMutation({ onError });
  const { data: account } = trpc.claudeCode.getResolvedAccount.useQuery({ chatId });
  const { subChatId } = wait;
  const { mutate: carryOn } = carryOnNow;
  const recover = useCallback(() => carryOn({ subChatId }), [carryOn, subChatId]);
  const waiting = wait.state === 'waiting';
  const canArm = (wait.state === 'off' || wait.state === 'stopped') && (wait.resetsAt ?? 0) > now;
  const continues = wait.kind === 'continue';
  return (
    <div className="ml-auto flex max-w-full flex-wrap justify-end gap-1">
      <ContinueAfterUsageLimit chatId={chatId} usageLimited={!wait.restart} onRetry={recover} />
      {waiting && (
        <RetryActionButton
          icon={X}
          label="Don't carry on"
          ariaLabel="Don't carry on by itself"
          tooltipText="Frink won't carry this chat on by itself. You can still carry on yourself."
          onClick={() => setArmed.mutate({ subChatId, armed: false })}
        />
      )}
      {canArm && (
        <RetryActionButton
          icon={Clock}
          label="Carry on at reset"
          ariaLabel="Carry on by itself at reset"
          tooltipText="Frink carries this chat on by itself once the limit resets."
          onClick={() => setArmed.mutate({ subChatId, armed: true })}
        />
      )}
      {!isLoginRemoved(account) && (
        <RetryActionButton
          {...(continues && { icon: Play })}
          label={continues ? (waiting ? 'Carry on now' : 'Continue') : 'Retry'}
          ariaLabel={continues ? 'Continue from where the chat stopped' : 'Send your message again'}
          tooltipText={waiting && !wait.restart ? NOW_TOOLTIP[wait.kind] : undefined}
          disabled={carryOnNow.isPending}
          onClick={recover}
        />
      )}
    </div>
  );
}

/** The recovery row of a chat stopped at its usage limit or cut off by Frink closing: what happens
 * next, in plain words, and the choices. A chat moved to another login shows its choices alone. */
export function LimitWaitLine({ chatId, wait }: { chatId: string; wait: LimitWait }) {
  const now = useNowUntil([wait.resumeAt, wait.resetsAt]);
  const copy = limitWaitCopy(wait, now, isMacOS());
  return (
    <div className="px-2 mt-1 flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
      {copy && (
        <div role="status" aria-live="polite" className="min-w-0 flex-[1_1_16rem] py-1">
          <p className="text-sm text-muted-foreground">{copy.line}</p>
          {copy.detail && <p className="text-xs text-muted-foreground">{copy.detail}</p>}
        </div>
      )}
      <LimitWaitActions chatId={chatId} wait={wait} now={now} />
    </div>
  );
}
