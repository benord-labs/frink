import { useState } from 'react';
import { toast } from 'sonner';
import type { NoticedSwitch } from '../../../shared/types/noticed';
import { trpc } from '../trpc';

/** Whether it is on; null while this Frink has nothing to notice with, or main hasn't said yet.
 * `onTold` also runs whenever something was seen. */
export function useNoticedSwitch(onTold?: () => void): NoticedSwitch {
  const [value, setValue] = useState<NoticedSwitch>(null);
  trpc.noticed.switchLive.useSubscription(undefined, {
    onData: (next) => {
      setValue(next);
      onTold?.();
    },
  });
  return value;
}

/** What the owner can do about it. Each one shows on the page at once. */
export function useNoticedActions() {
  const utils = trpc.useUtils();
  const after = {
    onSettled: () => utils.noticed.invalidate(),
    onError: ({ message }: { message: string }) =>
      toast.error("That didn't work. Nothing was changed.", { description: message }),
  };
  const { mutate: turnOn } = trpc.noticed.turnOn.useMutation(after);
  const { mutate: turnOff } = trpc.noticed.turnOff.useMutation(after);
  const { mutate: pause } = trpc.noticed.pause.useMutation(after);
  const { mutate: forget } = trpc.noticed.forget.useMutation(after);
  const { mutate: never } = trpc.noticed.never.useMutation(after);
  const { mutate: allow } = trpc.noticed.allow.useMutation(after);
  return { turnOn, turnOff, pause, forget, never, allow };
}
