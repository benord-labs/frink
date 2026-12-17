/** A run of steps folded behind one bar ("Worked for 2m", "3 steps") until it is opened. */

import { Button } from '@benord-labs/frink-primitives';
import { ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { cn } from '../../../lib/utils';

export function CollapsibleSteps({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  const [isExpanded, setIsExpanded] = useState(false);
  return (
    <div className="mb-2" data-collapsible-steps="true">
      <Button
        variant="ghost"
        size="auto"
        className="min-h-6 max-w-full justify-start gap-1 rounded-md px-2 py-0 text-left text-sm font-normal text-muted-foreground hover:bg-transparent hover:text-foreground"
        onClick={() => setIsExpanded((prev) => !prev)}
        aria-expanded={isExpanded}
      >
        <span className="truncate tabular-nums">{label}</span>
        <ChevronRight
          aria-hidden
          className={cn(
            'size-3.5 shrink-0 opacity-70 transition-[rotate] duration-150',
            isExpanded && 'rotate-90',
          )}
        />
      </Button>
      {isExpanded && <div className="mt-1 space-y-1.5">{children}</div>}
    </div>
  );
}
