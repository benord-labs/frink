import { type ReactElement, useId } from 'react';
import type { AppBotRequest } from '../../../../../shared/types/bot';
import { BotChip } from '../BotChip';

/** Sites as people say them; one that is not https keeps its scheme. */
export const sitesText = (sites: string[]): string =>
  sites.map((site) => site.replace(/^https:\/\//, '')).join(', ');

type Props = {
  /** What "always" is a yes to. It is shown in full, and without it "always" is not offered. */
  always: AppBotRequest | null;
  isBusy?: boolean;
  onYes: () => void;
  /** Gets exactly what was shown. */
  onAlways: (shown: AppBotRequest) => void;
  onNo: () => void;
};

/** Yes, Yes always, or Not now, to an app that wants the bot. */
export function BotPermission({
  always,
  isBusy = false,
  onYes,
  onAlways,
  onNo,
}: Props): ReactElement {
  const noteId = useId();
  return (
    <div className="max-w-full">
      <div className="flex flex-wrap gap-2 py-1.5">
        <BotChip isFirst disabled={isBusy} onClick={onYes}>
          Yes
        </BotChip>
        {always && (
          <BotChip disabled={isBusy} aria-describedby={noteId} onClick={() => onAlways(always)}>
            Yes, always
          </BotChip>
        )}
        <BotChip disabled={isBusy} onClick={onNo}>
          Not now
        </BotChip>
      </div>
      {always && (
        <p
          id={noteId}
          className="max-w-[520px] px-0.5 text-[13px] leading-5 text-muted-foreground wrap-anywhere"
        >
          {sitesText(always.sites)}: {always.why}
        </p>
      )}
    </div>
  );
}
