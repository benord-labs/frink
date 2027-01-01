import { useAtomValue } from 'jotai';
import { toast } from 'sonner';
import type { BotDecision } from '../../../shared/types/bot';
import { trpc } from '../trpc';
import { botHomeAtom } from './bot-chat';

const onError = ({ message }: { message: string }): void => void toast.error(message);

type BotWork = {
  decide: (decision: BotDecision) => void;
  /** `shown` is the message above the button they pressed. */
  answer: (id: string, text: string, shown?: string) => void;
  stop: (id: string) => void;
  retry: (id: string) => void;
  /** The item whose answer is on its way. */
  busyId: string | null;
};

/** The person's answers to background work. What came of them arrives with the bot's own news. */
export function useBotWork(): BotWork {
  const decide = trpc.bot.decide.useMutation({ onError });
  const answer = trpc.bot.answer.useMutation({ onError });
  const cancel = trpc.bot.cancel.useMutation({ onError });
  const retry = trpc.bot.retry.useMutation({ onError });
  const busy = [decide, answer, cancel, retry].find(({ isPending }) => isPending);
  return {
    decide: decide.mutate,
    answer: (id, text, shown) => answer.mutate({ id, text, shown }),
    stop: (id) => cancel.mutate({ id }),
    retry: (id) => retry.mutate({ id }),
    busyId: busy?.variables?.id ?? null,
  };
}

/** Wakes the bot if it sleeps. */
export function useWakeBot(): () => void {
  const isAsleep = useAtomValue(botHomeAtom)?.status === 'asleep';
  const { mutate } = trpc.bot.setPaused.useMutation({ onError });
  return () => {
    if (isAsleep) mutate({ paused: false });
  };
}
