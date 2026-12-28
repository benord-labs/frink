import { Button } from '@benord-labs/frink-primitives';
import { useSetAtom } from 'jotai';
import type { ReactElement } from 'react';
import { BOT_ACCENT_CLASS, botAccentStyle } from '@/lib/bot/bot-colours';
import { cn } from '@/lib/utils';
import type { BotProfile } from '../../../../../shared/types/bot';
import { pendingAccountAuthAtom } from '../../../../lib/atoms';

type Props = {
  profile: BotProfile;
  /** The login that is signed out on this computer; null when there is none. */
  account: string | null;
};

/** In place of the message box while the bot has no Claude login to work with. */
export function BotSignIn({ profile, account }: Props): ReactElement {
  const signIn = useSetAtom(pendingAccountAuthAtom);
  return (
    <div className="relative z-10 min-w-0 px-2 pb-5">
      <div className="mx-auto flex w-full max-w-2xl flex-wrap items-center justify-center gap-x-4 gap-y-2 rounded-[27px] glass-float px-5 py-2.5 ring-1 ring-foreground/8">
        <p className="text-[15px] text-foreground">I need your Claude login to think.</p>
        <Button
          size="auto"
          className={cn('h-9 rounded-full px-4 py-0 text-sm hover:brightness-95', BOT_ACCENT_CLASS)}
          style={botAccentStyle(profile.colour)}
          onClick={() =>
            signIn({
              mode: account === null ? 'add' : 'reauth',
              accountLabel: account ?? '',
              returnToSettings: false,
              provider: 'claude-code',
            })
          }
        >
          Connect Claude
        </Button>
      </div>
    </div>
  );
}
