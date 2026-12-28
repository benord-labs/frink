import { Button } from '@benord-labs/frink-primitives';
import type { ReactElement, ReactNode } from 'react';
import { cn } from '@/lib/utils';

export const BOT_ROW_CLASS =
  'flex min-h-[42px] w-full items-center gap-[13px] rounded-xl px-2.5 text-[15px] leading-normal text-foreground';

type Props = {
  /** 20px wide; empty keeps the label in line with the others. */
  icon: ReactNode;
  label: string;
  /** At most one quiet word or two. */
  quiet?: string;
  /** One blue word instead: there is something to do here. */
  link?: string;
  isMuted?: boolean;
  onClick?: () => void;
  /** Its name in `BotPaneView.row`: focus comes back here from what it opened. */
  id?: string;
};

/** An icon, a word or two, and at most one quiet word. */
export function BotRow({ icon, label, quiet, link, isMuted, onClick, id }: Props): ReactElement {
  const content = (
    <>
      <span className="flex w-5 shrink-0 justify-center">{icon}</span>
      <span className={cn('min-w-0 flex-1 truncate text-left', isMuted && 'text-muted-foreground')}>
        {label}
      </span>
      {quiet && (
        <span className="max-w-[45%] shrink-0 truncate text-sm text-muted-foreground">{quiet}</span>
      )}
      {link && <span className="shrink-0 text-sm text-blue-600 dark:text-blue-400">{link}</span>}
    </>
  );
  if (!onClick) return <div className={BOT_ROW_CLASS}>{content}</div>;
  return (
    <Button
      data-bot-row={id}
      variant="ghost"
      size="auto"
      className={cn(
        BOT_ROW_CLASS,
        'justify-start py-0 font-normal tracking-normal focus-visible:ring-inset focus-visible:ring-offset-0',
      )}
      onClick={onClick}
    >
      {content}
    </Button>
  );
}
