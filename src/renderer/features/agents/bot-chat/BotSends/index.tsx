import { useAtomValue } from 'jotai';
import type { ReactElement } from 'react';
import { WhoAsks } from '@/components/PermissionPrompt/WhoAsks';
import { BotSend } from '@/features/bot';
import { useSubAgentTitle } from '@/lib/agent-chat/sub-agents/use-sub-agent-title';
import { activeOverlayAtom } from '@/lib/atoms/agent-navigation-atoms';
import { botChatsOpenAtom, botSendsAtom } from '@/lib/bot/bot-sends';
import type { ApprovalDecision } from '@/hooks/usePermissionPrompts';
import { AskBox } from '../AskBox';

type Props = {
  /** In the window's corner, where they stand only while the bot's chat is not on screen. */
  isLoose?: boolean;
  onAnswered?: () => void;
};

/** The messages that wait for a yes, the oldest first. Nothing when none does. */
export function BotSends({ isLoose, onAnswered }: Props): ReactElement | null {
  const { waiting, approve, deny } = useAtomValue(botSendsAtom);
  // Settings and the like open over the chat, which stays there unseen.
  const isCovered = useAtomValue(activeOverlayAtom) !== null;
  const isBotChatOpen = useAtomValue(botChatsOpenAtom) > 0 && !isCovered;
  const [request] = waiting;
  const subAgentTitle = useSubAgentTitle(request?.chatId);
  if (!request?.prompt || (isLoose && isBotChatOpen)) return null;
  const { requestId, prompt, path } = request;
  const yes = (decision?: ApprovalDecision): void => {
    approve(requestId, decision);
    onAnswered?.();
  };
  return (
    <AskBox label="Message to send" count={waiting.length} isLoose={isLoose}>
      <div className="mb-1 empty:hidden">
        <WhoAsks chatId={request.chatId} subAgentTitle={subAgentTitle} />
      </div>
      <BotSend
        key={requestId}
        prompt={prompt}
        site={path}
        onYes={() => yes()}
        onAlways={(ruleString) => yes({ scope: 'user', ruleString, ruleType: 'allow' })}
        onNo={() => {
          deny(requestId);
          onAnswered?.();
        }}
      />
    </AskBox>
  );
}
