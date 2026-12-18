/** Stop one agent, workflow or command from its own view, while the chat waits between turns. The
 * last thing a chat waits on stops through the chat's own Stop, which ends the wait with it. */

import { Button } from '@benord-labs/frink-primitives';
import { useAtomValue } from 'jotai';
import { toast } from 'sonner';
import {
  agentChatIndexAtom,
  wakeHeldAtomFamily,
} from '../../../lib/stores/active-transport-registry';
import { trpc } from '../../../lib/trpc';
import { Tooltip, TooltipContent, TooltipTrigger } from '../../../components/ui/tooltip';

type AgentStopProps = { subChatId: string; taskId: string };

const failed = (description: string) => toast.error('Couldn’t stop it', { description });

export function AgentStop({ subChatId, taskId }: AgentStopProps) {
  const hold = useAtomValue(wakeHeldAtomFamily(subChatId));
  const chatId = useAtomValue(agentChatIndexAtom).get(subChatId);
  const stopChat = trpc.socket.sendStop.useMutation({
    onSuccess: (result) => {
      if (!result.success) failed(result.reason ?? '');
    },
    onError: (error) => failed(error.message),
  });
  const stopOne = trpc.socket.stopBackgroundTask.useMutation({
    onSuccess: (result) => {
      if (result.ok || result.reason === 'ended') return;
      // Everything else settled while it was stopping, so it ends the wait like the chat's Stop.
      if (result.reason === 'last' && chatId) stopChat.mutate({ chatId, subChatId });
      else failed(result.reason === 'timeout' ? 'It didn’t answer in time.' : result.reason);
    },
    onError: (error) => failed(error.message),
  });
  // Only between turns: while one streams, the composer's Stop owns the chat.
  const item = hold?.waitingOn.find((candidate) => candidate.id === taskId);
  if (!hold || !item?.stoppable || !chatId) return null;
  const last = hold.waitingOn.length === 1;
  const pending = stopOne.isPending || stopChat.isPending;
  const stop = () =>
    last ? stopChat.mutate({ chatId, subChatId }) : stopOne.mutate({ subChatId, taskId });
  return (
    <Tooltip delayDuration={300}>
      <TooltipTrigger asChild>
        {/* Pulled out by its padding, so the word lines up with the ages and output below. */}
        <span className="-mr-2 inline-flex shrink-0">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-6 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
            disabled={pending}
            onClick={stop}
            aria-busy={pending || undefined}
          >
            {pending ? 'Stopping…' : 'Stop'}
          </Button>
        </span>
      </TooltipTrigger>
      <TooltipContent>
        {last
          ? 'It’s the last thing this chat is waiting on, so this ends the wait too.'
          : 'Stop just this one. Everything else keeps running.'}
      </TooltipContent>
    </Tooltip>
  );
}
