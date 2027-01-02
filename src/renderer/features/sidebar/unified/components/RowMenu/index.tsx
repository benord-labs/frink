/** The "…" menu at the end of a project or chat folder row, shown on hover or keyboard focus. */

import { Button } from '@benord-labs/frink-primitives';
import { MoreHorizontal } from 'lucide-react';
import { type ReactElement, type ReactNode, useState } from 'react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '../../../../../components/ui/dropdown-menu';
import { cn } from '../../../../../lib/utils';

export function RowMenu({ label, children }: { label: string; children: ReactNode }): ReactElement {
  const [isOpen, setIsOpen] = useState(false);
  return (
    <DropdownMenu open={isOpen} onOpenChange={setIsOpen}>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className={cn(
            'rounded',
            // Hover the row, or keyboard-focus the button itself. NOT group-focus-within (that kept
            // it visible whenever any chat below held focus).
            'opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100',
            isOpen && 'opacity-100',
          )}
          aria-label={label}
        >
          <MoreHorizontal className="h-3.5 w-3.5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
