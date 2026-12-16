/** A run of steps folded behind one bar ("Worked for 2m", "3 steps") until it is opened. */

import { Button } from '@benord-labs/frink-primitives';
import { ListTree } from 'lucide-react';
import { useState } from 'react';
import { ExpandIcon } from '../../../components/ui/expand-icon';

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
        className="w-full justify-start text-left font-normal flex justify-between rounded-md py-0.5 px-2 focus:outline-hidden focus:ring-2 focus:ring-ring focus:ring-offset-2"
        onClick={() => setIsExpanded((prev) => !prev)}
        aria-expanded={isExpanded}
      >
        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <ListTree className="w-3.5 h-3.5 shrink-0" />
          <span className="font-medium whitespace-nowrap">{label}</span>
        </div>
        <span className="p-1 rounded-md" aria-hidden="true">
          <ExpandIcon expanded={isExpanded} />
        </span>
      </Button>
      {isExpanded && <div className="mt-1 space-y-1.5">{children}</div>}
    </div>
  );
}
