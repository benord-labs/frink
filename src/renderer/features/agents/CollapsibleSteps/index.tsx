/** A run of steps folded behind one bar ("Worked for 2m", "3 steps") until it is opened. */

import { Button } from '@benord-labs/frink-primitives';
import { ChevronRight } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useOpenForRevealedCard } from '../../../lib/agent-chat/agents/reveal-card';
import { cn } from '../../../lib/utils';

export function CollapsibleSteps({
  label,
  toolCallIds,
  subChatId,
  children,
}: {
  label: ReactNode;
  /** The steps folded inside, so asking for one of their cards opens the fold. */
  toolCallIds: readonly string[];
  subChatId: string;
  children: ReactNode;
}) {
  const [isExpanded, setIsExpanded] = useState(false);
  useOpenForRevealedCard(toolCallIds, subChatId, () => setIsExpanded(true));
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
