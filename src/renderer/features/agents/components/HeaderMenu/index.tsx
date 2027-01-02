import { Button } from '@benord-labs/frink-primitives';
import { MoreHorizontal } from 'lucide-react';
import type { ReactNode } from 'react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';

type HeaderMenuProps = {
  /** Names the button for screen readers. */
  label: string;
  tooltip: string;
  className?: string;
  /** The menu's items. */
  children: ReactNode;
};

/** The ⋯ menu of a pane's or a chat's header. */
export function HeaderMenu({ label, tooltip, className, children }: HeaderMenuProps) {
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              onClick={(e) => e.stopPropagation()}
              className={cn('text-xs p-2 rounded motion-reduce:transition-none', className)}
              aria-label={label}
              iconOnly
            >
              <MoreHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side="bottom">{tooltip}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end" className="w-64">
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
