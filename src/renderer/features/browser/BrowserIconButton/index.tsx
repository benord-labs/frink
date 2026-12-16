import { Button } from '@benord-labs/frink-primitives';
import type { LucideIcon } from 'lucide-react';
import type { MouseEvent, ReactNode } from 'react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

type BrowserIconButtonProps = {
  icon: LucideIcon;
  label: string;
  /** Tooltip text when it should say more than the label, e.g. why the button is off. */
  hint?: ReactNode;
  onClick?: (event: MouseEvent<HTMLButtonElement>) => void;
  disabled?: boolean;
  pressed?: boolean;
  className?: string;
};

/** A 24px icon button whose tooltip opens upward, away from the page, so it never freezes it. */
export function BrowserIconButton({
  icon: Icon,
  label,
  hint,
  onClick,
  disabled = false,
  pressed,
  className,
}: BrowserIconButtonProps) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          iconOnly
          aria-label={label}
          aria-pressed={pressed}
          aria-disabled={disabled || undefined}
          onClick={disabled ? undefined : onClick}
          className={cn(
            'h-6 w-6 shrink-0 rounded-md p-0 text-muted-foreground hover:text-foreground',
            pressed && 'bg-foreground/10 text-foreground',
            className,
          )}
        >
          <Icon className="size-4" aria-hidden />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top">{hint ?? label}</TooltipContent>
    </Tooltip>
  );
}
