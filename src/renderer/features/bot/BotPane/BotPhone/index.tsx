import { QRCodeSVG } from 'qrcode.react';
import { type ReactElement, useEffect, useState } from 'react';
import { trpc } from '@/lib/trpc';
import { mobilePairingLink } from '../../../../../shared/types/remote/mobile';
import { BotChip } from '../../chat/BotChip';

const takeFocus = (code: HTMLElement | null): void => code?.focus();

/** One code to scan. Making it lets phones reach this computer, so it takes a press. */
export function BotPhone({ isPaired }: { isPaired: boolean }): ReactElement {
  const enable = trpc.mobile.enable.useMutation();
  const pair = trpc.mobile.pair.useMutation();
  const isOld = useIsPast(pair.data?.expiresAt);
  const isBusy = enable.isPending || pair.isPending;
  const error = enable.error ?? pair.error;
  const showCode = (): void => {
    pair.reset();
    enable.mutate(undefined, { onSuccess: () => pair.mutate() });
  };
  if (pair.data && !isOld && !isPaired) {
    return (
      <div
        // It takes the place of the button that had the keyboard.
        ref={takeFocus}
        tabIndex={-1}
        className="flex flex-col items-center gap-4 pt-4 text-center outline-none"
      >
        <div className="rounded-2xl bg-white p-3">
          <QRCodeSVG
            value={mobilePairingLink(pair.data.pairing)}
            size={200}
            title="Scan to pair your iPhone with Frink"
          />
        </div>
        <p className="text-[15px] leading-6 text-foreground">Scan me with your iPhone’s camera.</p>
      </div>
    );
  }
  return (
    <div className="flex flex-col items-center gap-4 pt-6 text-center">
      <p role={error ? 'alert' : 'status'} className="text-[15px] leading-6 text-foreground">
        {error?.message ?? (isPaired ? 'I’m on your phone.' : 'Take me with you?')}
      </p>
      {!isPaired && (
        <BotChip isFirst disabled={isBusy} onClick={showCode}>
          {error ? 'Try again' : isOld ? 'New code' : 'Show the code'}
        </BotChip>
      )}
    </div>
  );
}

/** Whether a time (ISO) has passed, as it passes. */
function useIsPast(time: string | undefined): boolean {
  const [past, setPast] = useState<string>();
  useEffect(() => {
    if (!time) return;
    const timer = window.setTimeout(setPast, Date.parse(time) - Date.now(), time);
    return () => window.clearTimeout(timer);
  }, [time]);
  return time !== undefined && past === time;
}
