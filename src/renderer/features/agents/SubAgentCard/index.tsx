import { Button } from '@benord-labs/frink-primitives';
import type { ReactElement } from 'react';
import { aiProviderMark } from '@/components/AiProviderMark';
import { TextShimmer } from '@/components/ui/text-shimmer';
import { SUB_AGENT_STATE_LABEL, subAgentName } from '@/lib/agent-chat/sub-agents/sub-agent-words';
import { useBotColour } from '@/lib/bot/bot-chat';
import { trpc } from '@/lib/trpc';
import { cn } from '@/lib/utils';
import type { SubAgentLink, SubAgentView } from '../../../../shared/types/sub-agents';
import { useOpenChatFrom } from '../hooks/use-open-chat-from';

/** As the bot's other cards look. */
const BOT_CARD_CLASS = 'mx-2 max-w-[340px] rounded-[19px] border-0 bg-accent px-4 py-[11px]';

/** How it stands now, and why when it did not get to the end. */
function State({ state, problem }: Pick<SubAgentView, 'state' | 'problem'>): ReactElement {
  const label = SUB_AGENT_STATE_LABEL[state];
  if (state === 'working') {
    return (
      <TextShimmer as="span" duration={1.2}>
        {label}
      </TextShimmer>
    );
  }
  const hasProblem = problem && state !== 'needs_permission';
  return (
    <span className={cn(state === 'failed' && 'text-destructive')}>
      {hasProblem ? `${label}: ${problem}` : label}
    </span>
  );
}

type Props = {
  link: SubAgentLink;
  /** The chat the card is in; empty in a view of another agent's own messages. */
  chatId: string;
};

/** Who the agent asked, for what, how that stands, and the way into its chat. */
export function SubAgentCard({ link, chatId }: Props): ReactElement {
  const { data } = trpc.subAgents.byChat.useQuery({ chatId: link.chatId });
  const open = useOpenChatFrom(chatId);
  const isBotHome = useBotColour() !== null;
  const Mark = aiProviderMark(link.agent);
  const title = data?.title ?? link.title;
  // Null once its chat is deleted, so there is nothing left to open.
  const isGone = data === null;
  return (
    <div
      className={cn(
        'flex items-center gap-2 overflow-hidden rounded-lg border border-border p-2 text-xs',
        isBotHome ? BOT_CARD_CLASS : 'glass-card',
      )}
    >
      <Mark className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="flex min-w-0 gap-1.5">
          <span className="shrink-0 font-medium text-muted-foreground">
            Asked {subAgentName(link.agent)}
          </span>
          <span className="truncate text-muted-foreground/60" title={title}>
            {title}
          </span>
        </p>
        <p role="status" className="line-clamp-2 wrap-anywhere text-muted-foreground/60">
          {data && <State state={data.state} problem={data.problem} />}
        </p>
      </div>
      {!isGone && (
        <Button
          variant="secondary"
          size="sm"
          className="h-7 shrink-0 text-xs"
          aria-label={`Open ${title}`}
          onClick={() => open(link.chatId)}
        >
          Open
        </Button>
      )}
    </div>
  );
}
