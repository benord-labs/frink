import { Button } from '@benord-labs/frink-primitives';
import { useAtomValue } from 'jotai';
import { ArrowLeft } from 'lucide-react';
import { type ReactElement, useEffect } from 'react';
import { noteSubAgentChat } from '@/lib/agent-chat/sub-agents/sub-agent-chats';
import { botChatAtom } from '@/lib/bot/bot-chat';
import { useOpenBot } from '@/lib/bot/use-open-bot';
import { trpc } from '@/lib/trpc';
import { BOT_PROFILE } from '../../../../shared/types/bot';
import { useOpenChatFrom } from '../hooks/use-open-chat-from';

/** Above a sub-agent's chat: whose it is, and the way back there. Nothing above any other chat. */
export function SubAgentBar({ chatId }: { chatId: string }): ReactElement | null {
  const { data: parent } = trpc.subAgents.parent.useQuery({ chatId });
  const bot = useAtomValue(botChatAtom)?.profile ?? BOT_PROFILE;
  const open = useOpenChatFrom(chatId);
  const openBot = useOpenBot(open);
  const isSubAgent = Boolean(parent);
  useEffect(() => {
    if (isSubAgent) noteSubAgentChat(chatId);
  }, [isSubAgent, chatId]);
  if (!parent) return null;
  const name = parent.isBot ? bot.name : parent.parentName;
  return (
    <div className="flex shrink-0 items-center gap-1.5 border-b border-border/30 px-2 pb-1 text-xs text-muted-foreground">
      <Button
        variant="ghost"
        size="sm"
        className="h-7 shrink-0 gap-1 pr-2 pl-1.5 text-xs"
        aria-label={`Back to ${name}`}
        onClick={() => (parent.isBot ? openBot() : open(parent.parentChatId))}
      >
        <ArrowLeft className="size-3.5" aria-hidden />
        Back
      </Button>
      <span className="min-w-0 truncate" title={name}>
        Sub-agent of {name}
      </span>
    </div>
  );
}
