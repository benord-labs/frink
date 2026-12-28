import { type ReactElement, type ReactNode, useId } from 'react';

type Props = {
  title: string;
  /** One plain line saying what the section is for. */
  hint?: string;
  action?: ReactNode;
  children: ReactNode;
};

/** One part of the Bot page: a heading over its rows. */
export function BotSection({ title, hint, action, children }: Props): ReactElement {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="space-y-2">
      <div className="flex min-h-7 items-end justify-between gap-3">
        <div className="min-w-0">
          <h2 id={headingId} className="text-sm font-medium text-foreground">
            {title}
          </h2>
          {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}
