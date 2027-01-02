import { useAtomValue, useSetAtom } from 'jotai';
import { type ReactNode, useLayoutEffect } from 'react';
import { botHomeAtom, focusMessageBox, useBotLook } from '@/lib/bot/bot-chat';
import { botChatsOpenAtom, botSendsAtom } from '@/lib/bot/bot-sends';
import { useBotWork } from '@/lib/bot/use-bot-work';
import type { BotItem } from '../../../../../shared/types/bot';
import { asksOf, type QueuedJob } from '../../../../../shared/lib/bot/queue';
import { AgentQueueIndicator } from '../../ui/agent-queue-indicator';
import { AskBox } from '../AskBox';
import { BotSends } from '../BotSends';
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

type WaitingProps = { chatId: string; items: BotItem[]; hasCardAbove: boolean };

function Waiting({ chatId, items, hasCardAbove }: WaitingProps): ReactNode {
  const asks = asksOf(items);
  const { renderItem, viewer } = useRenderItem(chatId, items);
  const item = asks[0];
  return (
    <>
      {item && (
        <AskBox label="Waiting for you" count={asks.length} hasCardAbove={hasCardAbove}>
          {renderItem(item, true)}
        </AskBox>
      )}
      {viewer}
    </>
  );
}

/** The messages that wait for a yes, which stand here while this chat is on screen. */
function Sends({ chatId }: { chatId: string }): ReactNode {
  const setOpen = useSetAtom(botChatsOpenAtom);
  useLayoutEffect(() => {
    setOpen((count) => count + 1);
    return () => setOpen((count) => count - 1);
  }, [setOpen]);
  return <BotSends onAnswered={() => focusMessageBox(chatId)} />;
}

/** What the bot does next, on its message box. Nothing when nothing waits. */
export function BotQueue(props: Props): ReactNode {
  const look = useBotLook(props.chatId);
  const items = useAtomValue(botHomeAtom)?.items ?? [];
  const hasSends = useAtomValue(botSendsAtom).waiting.length > 0;
  if (!look) return null;
  return (
    <>
      <Sends chatId={props.chatId} />
      <Waiting chatId={props.chatId} items={items} hasCardAbove={hasSends} />
      {props.jobs.length > 0 && (
        <Queue {...props} hasCardAbove={hasSends || asksOf(items).length > 0} />
      )}
    </>
  );
}
