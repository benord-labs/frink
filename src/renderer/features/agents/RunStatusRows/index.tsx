/**
 * RunStatusRows — the full end-of-run stack for a sub-chat, in one mount: accept
 * (TaskAcceptBar), a stopped task's Continue/Retry (TaskControls) and an interrupted run's
 * (InterruptedRunControls), all RunStatusRow grammar. Their states are mutually exclusive (accept + retry share one
 * sub-chat-scoped task resolver; resume is marker-gated), so at most one row renders.
 */

import { Button } from '@benord-labs/frink-primitives';
import { useAtomValue } from 'jotai';
import { Square } from 'lucide-react';
import { toast } from 'sonner';
import type { WakeHoldState } from '../../../../shared/types/wake-hold';
import { Tooltip, TooltipContent, TooltipTrigger } from '../../../components/ui/tooltip';
import {
  agentClockAtom,
  chatAgentSectionsAtomFamily,
} from '../../../lib/agent-chat/agents/agents-atoms';
import { statusLine } from '../../../lib/agent-chat/agents/status-line';
import {
  agentActivityAtomFamily,
  wakeHeldAtomFamily,
} from '../../../lib/stores/active-transport-registry';
import { backgroundWorkItems } from '../../../lib/stores/background-work-items';
import { trpc } from '../../../lib/trpc';
import { describeStep } from '../AgentRow';
import { AgentsStatusLine } from '../AgentsStatusLine';
import { InterruptedRunControls } from '../InterruptedRunControls';
import { TaskAcceptBar, TaskControls } from '../main/active-chat/components';
import { stopSubAgents } from '../main/active-chat/utils/stop-turn';

type RunStatusRowsProps = {
  subChatId: string;
  /** The chat's pinned task (chats.taskId) — the acting task for non-flow chats. */
  pinnedTaskId: string | null;
  chatId: string | null;
  /** Streaming state: the background-work row hands its Stops to the composer while a turn streams. */
  isTurnActive: boolean;
  /**
   * True while a flow surface owns the chat's terminal verb — see {@link BackgroundWaitRow}. Also
   * true while the driving-task query is still PENDING: a flow chat derives 'composer' before its
   * first result, so trusting that window would offer a raw stop on exactly the chats that must not
   * have one. The same value gates KeyboardShortcutsManager's `suppressRawStop`, from one expression
   * in ActiveChat, so the row and the Escape key can never disagree about who owns stopping.
   */
  flowSurfaceOwnsStop: boolean;
};

/** The session waits between wake bursts on work it started and resumes on its own; this row keeps
 * that wait visible and holds its only in-app Stop while no turn streams. */
function SessionStop({ stopTarget }: { stopTarget: { chatId: string; subChatId: string } }) {
  // The transport's own abort, so a stop here is indistinguishable from the composer's.
  const stopWait = trpc.socket.sendStop.useMutation({
    onSuccess: (result) => {
      if (!result.success) toast.error('Couldn’t stop it', { description: result.reason });
    },
    onError: (error) => toast.error('Couldn’t stop it', { description: error.message }),
  });
  const stopAll = () => {
    stopWait.mutate(stopTarget);
    void stopSubAgents(stopTarget.subChatId);
  };
  return (
    <Tooltip delayDuration={300}>
      <TooltipTrigger asChild>
        {/* span keeps the tooltip alive while the button is disabled. */}
        <span className="inline-flex">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 px-2 gap-1 text-xs text-muted-foreground hover:text-foreground rounded-md"
            disabled={stopWait.isPending}
            onClick={stopAll}
            aria-label="Stop everything running in this chat"
            aria-busy={stopWait.isPending || undefined}
          >
            <Square className="size-2.5 fill-current" aria-hidden />
            <span>{stopWait.isPending ? 'Stopping…' : 'Stop'}</span>
          </Button>
        </span>
      </TooltipTrigger>
      <TooltipContent>
        Stop everything running in this chat. You can keep chatting afterwards.
      </TooltipContent>
    </Tooltip>
  );
}

/** The line for this sub-chat's live work, naming the whole chat's as the agent tabs do; or nothing.
 * `wakeHold` is passed in because the parent also branches on it. */
function LiveBackgroundWork({
  subChatId,
  chatId,
  wakeHold,
  isTurnActive,
  flowSurfaceOwnsStop,
}: Pick<RunStatusRowsProps, 'subChatId' | 'chatId' | 'isTurnActive' | 'flowSurfaceOwnsStop'> & {
  wakeHold: WakeHoldState | null;
}) {
  const agents = useAtomValue(agentActivityAtomFamily(subChatId));
  const now = useAtomValue(agentClockAtom);
  // An unsaved chat has no record yet, so its line says only what the hold names.
  const sections = useAtomValue(chatAgentSectionsAtomFamily(chatId ?? ''));
  const items = backgroundWorkItems(wakeHold, agents, isTurnActive);
  if (items.length === 0) return null;
  const line = statusLine(sections, items, now, describeStep);
  const stopTarget = chatId && !flowSurfaceOwnsStop ? { chatId, subChatId } : null;
  // While a turn streams, the composer's Stop owns the chat.
  const idleHold = wakeHold !== null && !isTurnActive;
  return (
    <AgentsStatusLine line={line} chatId={chatId}>
      {idleHold && stopTarget ? <SessionStop stopTarget={stopTarget} /> : null}
    </AgentsStatusLine>
  );
}

export function RunStatusRows({
  subChatId,
  pinnedTaskId,
  chatId,
  isTurnActive,
  flowSurfaceOwnsStop,
}: RunStatusRowsProps) {
  const wakeHold = useAtomValue(wakeHeldAtomFamily(subChatId));
  const row = (
    <LiveBackgroundWork
      subChatId={subChatId}
      chatId={chatId}
      wakeHold={wakeHold}
      isTurnActive={isTurnActive}
      flowSurfaceOwnsStop={flowSurfaceOwnsStop}
    />
  );

  // A held session has not finished, so none of the end-of-run affordances apply yet — accepting or
  // retrying a run that is about to write more would act on a half-finished state. The wait REPLACES
  // them, preserving this surface's one-row-at-a-time grammar.
  if (wakeHold) return row;

  // Unheld, the row only shows mid-turn, beside rows that stay mounted.
  return (
    <>
      {row}
      <TaskAcceptBar subChatId={subChatId} pinnedTaskId={pinnedTaskId} chatId={chatId} />
      <TaskControls subChatId={subChatId} pinnedTaskId={pinnedTaskId} />
      <InterruptedRunControls chatId={chatId} subChatId={subChatId} />
    </>
  );
}
