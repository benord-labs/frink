import { useAtomValue } from 'jotai';
import type { ReactNode } from 'react';
import { botHomeAtom, useBotLook } from '@/lib/bot/bot-chat';
import { useBotWork } from '@/lib/bot/use-bot-work';
import type { BotItem } from '../../../../../shared/types/bot';
import { asksOf, type QueuedJob } from '../../../../../shared/lib/bot/queue';
import { AgentQueueIndicator } from '../../ui/agent-queue-indicator';
import { useRenderItem } from '../use-render-item';

type Props = {
  chatId: string;
  /** From `useBotQueue`. */
  jobs: QueuedJob[];
};

/** It takes them in turn, so they can only be removed. */
function Queue({ chatId, jobs, hasCardAbove }: Props & { hasCardAbove: boolean }): ReactNode {
  const name = useBotLook(chatId)?.name;
  const { stop } = useBotWork();
  const timestamp = new Date();
  const queue = jobs.map(({ id, words, when }) => ({
    id,
    message: words,
    when,
    timestamp,
    status: 'pending' as const,
  }));
  return (
    <AgentQueueIndicator
      queue={queue}
      owner={name}
      onRemoveItem={stop}
      hasCardAbove={hasCardAbove}
    />
  );
}

function Waiting({ chatId, items }: { chatId: string; items: BotItem[] }): ReactNode {
  const asks = asksOf(items);
  const { renderItem, viewer } = useRenderItem(chatId, items);
  const item = asks[0];
  return (
    <>
      {item && (
        <section
          aria-label="Waiting for you"
          // The next one takes this place at once: a double click is an answer to the first only.
          onClickCapture={(e) => {
            if (e.detail > 1) e.stopPropagation();
          }}
          data-stacked-card
          className="border border-border glass-float rounded-t-2xl border-b-0 px-3 py-2 max-h-[40vh] overflow-y-auto"
        >
          {asks.length > 1 && (
            <p className="text-xs text-muted-foreground mb-1">{`1 of ${asks.length}`}</p>
          )}
          {renderItem(item, true)}
        </section>
      )}
      {viewer}
    </>
  );
}

/** What the bot does next, on its message box. Nothing when nothing waits. */
export function BotQueue(props: Props): ReactNode {
  const look = useBotLook(props.chatId);
  const items = useAtomValue(botHomeAtom)?.items ?? [];
  if (!look) return null;
  return (
    <>
      <Waiting chatId={props.chatId} items={items} />
      {props.jobs.length > 0 && <Queue {...props} hasCardAbove={asksOf(items).length > 0} />}
    </>
  );
}
