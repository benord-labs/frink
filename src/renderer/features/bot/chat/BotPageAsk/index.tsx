import type { ReactElement } from 'react';
import type { BotAskKind } from '../../../../../shared/types/bot';
import { BotChip } from '../BotChip';

type PageKind = Exclude<BotAskKind, 'question'>;

const OPEN_LABEL: Record<PageKind, string> = {
  sign_in: 'Sign in',
  human_check: 'Do the check',
  warning: 'Take a look',
};

type Props = {
  kind: PageKind;
  isBusy?: boolean;
  /** Shows the page itself, where the person deals with it. */
  onOpen: () => void;
  /** Tells the bot to carry on. */
  onDone: () => void;
  onNo: () => void;
};

/** The bot stopped at something only the person can do, on the page. */
export function BotPageAsk({ kind, isBusy = false, onOpen, onDone, onNo }: Props): ReactElement {
  return (
    <div className="flex flex-wrap gap-2 py-1.5">
      <BotChip isFirst disabled={isBusy} onClick={onOpen}>
        {OPEN_LABEL[kind]}
      </BotChip>
      <BotChip disabled={isBusy} onClick={onDone}>
        I’m done
      </BotChip>
      <BotChip disabled={isBusy} onClick={onNo}>
        Not now
      </BotChip>
    </div>
  );
}
