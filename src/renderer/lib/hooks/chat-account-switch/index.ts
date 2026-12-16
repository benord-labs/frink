import { type RefObject, useCallback } from 'react';
import { toast } from 'sonner';
import {
  AI_PROVIDERS,
  type AiProviderId,
  aiProvider,
  unsupportedModeMessage,
} from '../../../../shared/lib/ai-providers';
import { providerSwitchConfirm } from '../../../../shared/lib/ai-providers/switch-confirm';
import type { ChatMode } from '../../../../shared/types/chat-mode';
import { useConfirm } from '../../../components/ui/use-confirm';
import { notifyToolSwitch } from '../../ai-providers/tool-switch-message';
import { trpc } from '../../trpc';

/** A signed-in login a chat can move to. */
export type SwitchTarget = { id: string; label: string; type: AiProviderId };

type SwitchOptions = {
  /** False skips the confirm, where the click is already the intent (a blocked chat). */
  ask?: boolean;
  onSwitched?: () => void;
};

/** Says what changed: the new provider's "what came with you" note, else the login alone. */
function announceSwitch(
  from: AiProviderId | undefined,
  target: SwitchTarget,
  result: { modesReset: ChatMode[] },
) {
  const name = AI_PROVIDERS[target.type].name;
  notifyToolSwitch(
    from,
    target.type,
    from === target.type
      ? `This chat now uses ${target.label}. Its next reply reads the conversation again without the prompt cache.`
      : `This chat now uses ${target.label} (${name}).`,
  );
  const lost = result.modesReset.map((mode) => unsupportedModeMessage(target.type, mode));
  if (lost.length > 0) toast.info(`${lost.join(' ')} Those tabs are back in Agent mode.`);
}

/**
 * Moves a chat in place to another login. Another provider confirms first unless told not to ask,
 * then focus returns to `returnFocusTo`; render `confirmDialog` once in the owning component.
 */
export function useSwitchChatAccount(
  chatId: string | undefined,
  returnFocusTo?: RefObject<HTMLElement | null>,
) {
  const { confirm, confirmDialog } = useConfirm();
  const { data: chat } = trpc.chats.get.useQuery(
    { id: chatId ?? '' },
    { enabled: Boolean(chatId) },
  );
  const { mutateAsync, isPending } = trpc.chats.setChatAccount.useMutation();
  const from = aiProvider(chat?.provider)?.id;
  const switchTo = useCallback(
    async (target: SwitchTarget, { ask = true, onSwitched }: SwitchOptions = {}) => {
      if (!chatId) return;
      const onCloseAutoFocus = (event: Event) => {
        event.preventDefault();
        returnFocusTo?.current?.focus();
      };
      const question = ask ? providerSwitchConfirm(from, target.type) : null;
      if (question && !(await confirm({ ...question, destructive: false, onCloseAutoFocus }))) {
        return;
      }
      try {
        announceSwitch(from, target, await mutateAsync({ chatId, accountId: target.id }));
        onSwitched?.();
      } catch (error) {
        toast.error(error instanceof Error ? error.message : 'Could not switch this chat.');
      }
    },
    [chatId, from, confirm, mutateAsync, returnFocusTo],
  );
  return { switchTo, isSwitching: isPending, confirmDialog };
}
