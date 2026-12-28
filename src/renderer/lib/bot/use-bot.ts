import { toast } from 'sonner';
import { trpc } from '../trpc';

/** Frink's bot as the owner sees it, read again whenever main says something changed. */
export function useBot() {
  const utils = trpc.useUtils();
  trpc.bot.changed.useSubscription(undefined, {
    onData: () => void utils.bot.state.invalidate(),
  });
  return trpc.bot.state.useQuery(undefined, { refetchOnMount: 'always' });
}

/** For every change the owner makes to the bot: say why it failed, then show how things stand. */
export function useBotChange() {
  const utils = trpc.useUtils();
  return {
    onError: ({ message }: { message: string }): void => void toast.error(message),
    onSettled: () => utils.bot.state.invalidate(),
  };
}
