import { Button } from '@benord-labs/frink-primitives';
import { useStore } from 'jotai';
import { CircleQuestionMark } from 'lucide-react';
import type { ReactElement } from 'react';
import { prepareExplanation } from '../../../../../lib/agent-chat/explain/state';
import { useSendsToClaude } from '../../../../../lib/agent-chat/explain/use-sends-to-claude';
import { explainReply } from '../../../main/active-chat/utils/explain-reply';

/** Explains the whole reply whose action row it is in. */
export function ExplainButton(chat: { chatId: string; subChatId: string }): ReactElement {
  const store = useStore();
  const label = useSendsToClaude(chat.chatId) ? 'Explain with Claude' : 'Explain in plain words';
  return (
    <Button
      variant="ghost"
      size="icon"
      data-explain-reply
      onPointerEnter={() => prepareExplanation(chat.chatId)}
      onFocus={({ relatedTarget }) => {
        // Null when a closing panel or a returning window gives focus back: nobody reached for it.
        if (relatedTarget) prepareExplanation(chat.chatId);
      }}
      onClick={({ currentTarget }) => {
        const reply = currentTarget.closest<HTMLElement>('[data-assistant-message-id]');
        if (reply) explainReply(store, chat, reply, null);
      }}
      aria-label={label}
      title={label}
      className="rounded-md text-muted-foreground transition-[background-color,transform] duration-150 ease-out active:scale-[0.97] focus:outline-hidden focus:ring-2 focus:ring-ring focus:ring-offset-2"
    >
      <CircleQuestionMark className="w-3.5 h-3.5" />
    </Button>
  );
}
