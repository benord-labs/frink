import { Button } from '@benord-labs/frink-primitives';
import { useAtomValue } from 'jotai';
import type { ReactElement } from 'react';
import { WhoAsks } from '@/components/PermissionPrompt/WhoAsks';
import { BotCharacter, BotSend } from '@/features/bot';
import { useSubAgentTitle } from '@/lib/agent-chat/sub-agents/use-sub-agent-title';
import { activeOverlayAtom } from '@/lib/atoms/agent-navigation-atoms';
import { botChatAtom } from '@/lib/bot/bot-chat';
import { botChatsOpenAtom, botSendsAtom } from '@/lib/bot/bot-sends';
import type { ApprovalDecision } from '@/hooks/usePermissionPrompts';
import { trpc } from '@/lib/trpc';
import { AskBox } from '../AskBox';

type Props = {
  /** In the window's corner, where they stand only while the bot's chat is not on screen. */
  isLoose?: boolean;
  onAnswered?: () => void;
};

/** Who speaks, and the way to its chat: in the corner nothing else says that the card is the bot's. */
function FromBot(): ReactElement | null {
  const bot = useAtomValue(botChatAtom);
  const { mutate: open } = trpc.brief.openTarget.useMutation();
  if (!bot) return null;
  const { chatId, profile } = bot;
  return (
    <Button
      variant="ghost"
      size="auto"
      className="mb-1 gap-1 p-0 text-sm font-medium tracking-normal text-foreground hover:bg-transparent hover:underline"
      title={`Open ${profile.name}`}
      onClick={() => open({ chatId })}
    >
      <BotCharacter look={profile} mood="needs_you" size={26} />
      {profile.name}
    </Button>
  );
}

/** The messages that wait for a yes, the oldest first. Nothing when none does. */
export function BotSends({ isLoose, onAnswered }: Props): ReactElement | null {
  const { waiting, approve, deny } = useAtomValue(botSendsAtom);
  // Settings and the like open over the chat, which stays there unseen.
  const isCovered = useAtomValue(activeOverlayAtom) !== null;
  const isBotChatOpen = useAtomValue(botChatsOpenAtom) > 0 && !isCovered;
  const botChatId = useAtomValue(botChatAtom)?.chatId;
  const [request] = waiting;
  const subAgentTitle = useSubAgentTitle(request?.chatId);
  if (!request?.prompt || (isLoose && isBotChatOpen)) return null;
  const { requestId, prompt, path, chatId } = request;
  const yes = (decision?: ApprovalDecision): void => {
    approve(requestId, decision);
    onAnswered?.();
  };
  return (
    <AskBox label="Message to send" count={waiting.length} isLoose={isLoose}>
      {isLoose && <FromBot />}
      <div className="mb-1 empty:hidden">
        <WhoAsks chatId={chatId === botChatId ? undefined : chatId} subAgentTitle={subAgentTitle} />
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
