import type { ReactElement, ReactNode } from 'react';
import type { BotItem } from '../../../../../shared/types/bot';
import { AppIcon } from '@/components/AppIcon';

type Props = {
  app: NonNullable<BotItem['app']>;
  /** What follows the app's name: "says you bought a lamp". */
  children: ReactNode;
};

/** An app taps the bot on the shoulder. */
export function BotAppLine({ app, children }: Props): ReactElement {
  return (
    <p className="flex items-center gap-2 px-0.5 pt-5 pb-1 text-[13px] leading-5 text-muted-foreground">
      <AppIcon icon={app.icon} className="size-5 shrink-0 rounded-[5px]" />
      <span className="min-w-0 wrap-anywhere">
        <b className="font-medium text-foreground">{app.name}</b> {children}
      </span>
    </p>
  );
}
