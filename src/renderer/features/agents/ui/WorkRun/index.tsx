import { Button } from '@benord-labs/frink-primitives';
import { ChevronRight } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useOpenForRevealedCard } from '../../../../lib/agent-chat/agents/reveal-card';
import { cn } from '../../../../lib/utils';

type WorkRunProps = {
  label: string;
  /** The work the agent is on right now: its label is live, so it shimmers. */
  isActive: boolean;
  failedCount: number;
  /** The steps folded inside, so asking for one of their cards opens the run. */
  toolCallIds: readonly string[];
  subChatId: string;
  /** Built only when expanded, so a folded run costs one row. */
  renderBody: () => ReactNode;
};

/** One quiet line of text standing in for a run of consecutive steps; opening it shows their cards. */
export function WorkRun({
  label,
  isActive,
  failedCount,
  toolCallIds,
  subChatId,
  renderBody,
}: WorkRunProps) {
  const [isExpanded, setIsExpanded] = useState(false);
  useOpenForRevealedCard(toolCallIds, subChatId, () => setIsExpanded(true));
  return (
    <div data-work-run>
      <Button
        variant="ghost"
        size="auto"
        aria-expanded={isExpanded}
        title={label}
        onClick={() => setIsExpanded((expanded) => !expanded)}
        className="group/run min-h-6 max-w-full justify-start gap-1 rounded-md px-2 py-0 text-left text-sm font-normal text-muted-foreground hover:bg-transparent hover:text-foreground"
      >
        {/* Keyed by its words: the sweep's text-clipped mask can keep the old words' shapes, so a
            new label gets a new element. */}
        <span key={label} className={cn('min-w-0 truncate', isActive && 'shimmer-text')}>
          {label}
        </span>
        {failedCount > 0 && (
          <span className="shrink-0 text-destructive">· {failedCount} failed</span>
        )}
        <ChevronRight
          aria-hidden
          className={cn(
            'size-3.5 shrink-0 opacity-50 transition-[opacity,rotate] duration-150 group-hover/run:opacity-80',
            isExpanded && 'rotate-90',
          )}
        />
      </Button>
      {isExpanded && <div className="mt-1 space-y-1.5">{renderBody()}</div>}
    </div>
  );
}
