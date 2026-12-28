import { Button, type ButtonProps } from '@benord-labs/frink-primitives';
import type { ReactElement } from 'react';
import { cn } from '@/lib/utils';

type Props = Omit<ButtonProps, 'variant' | 'size'> & {
  /** The answer most people give. */
  isFirst?: boolean;
};

/** One answer the person can give with a press. */
export function BotChip({ isFirst = false, className, ...props }: Props): ReactElement {
  return (
    <Button
      variant="ghost"
      size="auto"
      className={cn(
        'h-9 rounded-full px-4 py-0 text-sm font-medium tracking-normal',
        isFirst
          ? 'bg-foreground text-background hover:bg-foreground/85 hover:text-background'
          : 'text-foreground inset-ring inset-ring-foreground/20 hover:bg-accent',
        className,
      )}
      {...props}
    />
  );
}
