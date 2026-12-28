import { useAtomValue } from 'jotai';
import type { ReactElement, ReactNode } from 'react';
import { BotLiveLine } from '@/features/bot';
import { botHomeAtom, useBotColour } from '@/lib/bot/bot-chat';
import { BOT_BUBBLE_CLASS } from '@/lib/bot/bot-colours';
import { cn } from '@/lib/utils';
import { stopTurn } from '../../main/active-chat/utils/stop-turn';
import { agentChatStore } from '../../stores/agent-chat-store';

/** Words in a reply: in a bubble in the bot's chat, as they are in any other. */
export function BotReply({ children }: { children: ReactNode }): ReactNode {
  if (useBotColour() === null) return children;
  return (
    // Markdown brings its own line breaks, and tables and code scroll inside the bubble.
    <div
      className={cn(
        BOT_BUBBLE_CLASS,
        'mx-2 min-w-0 bg-accent py-[5px] whitespace-normal text-foreground [&_[data-part-type=text]]:px-0 [&_pre]:max-w-full [&_pre]:overflow-x-auto',
        '[&_:is(p,li)]:text-[14.5px] [&_:is(p,li)]:leading-[22px] [&_:is(p,li)]:text-foreground',
      )}
    >
      {children}
    </div>
  );
}

/** The one line that says what the bot is doing, while it does it, with the page it is on. */
export function BotDoing({ children }: { children: string }): ReactElement {
  const home = useAtomValue(botHomeAtom);
  if (home?.live) {
    const { chatId, subChatId, live } = home;
    const stop = () => agentChatStore.get(subChatId)?.stop();
    return (
      <div className="px-2">
        <BotLiveLine {...live} onStop={() => void stopTurn({ chatId, subChatId, stop })} />
      </div>
    );
  }
  return (
    <p className="flex items-center gap-2 px-3 py-1 text-sm text-muted-foreground">
      <span
        aria-hidden
        className="size-2 shrink-0 rounded-full bg-current motion-safe:animate-pulse"
      />
      <span className="min-w-0 truncate">{children}</span>
    </p>
  );
}
