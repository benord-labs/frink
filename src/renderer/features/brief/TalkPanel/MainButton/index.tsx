import { Button } from '@benord-labs/frink-primitives';
import type { ComponentProps, ReactElement } from 'react';
import { cn } from '@/lib/utils';

/** The one thing to do next: a plain filled button, quieter than the app's bright one, so the voice
 * line stays the brightest thing on the panel. */
export function MainButton({ className, ...props }: ComponentProps<typeof Button>): ReactElement {
  return (
    <Button
      variant="ghost"
      className={cn(
        'bg-foreground/10 text-foreground hover:bg-foreground/15 active:bg-foreground/20',
        className,
      )}
      {...props}
    />
  );
}
