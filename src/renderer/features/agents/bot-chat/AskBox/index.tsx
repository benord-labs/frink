import type { ReactElement, ReactNode } from 'react';
import { cn } from '@/lib/utils';

type Props = {
  label: string;
  /** How many wait, this one included. */
  count: number;
  /** Stands by itself in the window's corner, not on the message box. */
  isLoose?: boolean;
  hasCardAbove?: boolean;
  children: ReactNode;
};

/** What the bot waits for the owner to answer, one at a time. */
export function AskBox({ label, count, isLoose, hasCardAbove, children }: Props): ReactElement {
  return (
    <section
      aria-label={label}
      // The next one takes this place at once: a double click is an answer to the first only.
      onClickCapture={(e) => {
        if (e.detail > 1) e.stopPropagation();
      }}
      data-stacked-card={isLoose ? undefined : true}
      className={cn(
        'border border-border glass-float px-3 py-2 max-h-[40vh] overflow-y-auto',
        isLoose ? 'rounded-2xl' : 'border-b-0',
        !isLoose && !hasCardAbove && 'rounded-t-2xl',
      )}
    >
      {count > 1 && <p className="text-xs text-muted-foreground mb-1">{`1 of ${count}`}</p>}
      {children}
    </section>
  );
}
