import { Button } from '@benord-labs/frink-primitives';
import { type ComponentType, type ReactNode, useState } from 'react';
import { ExpandIcon } from '../../../../components/ui/expand-icon';
import { TextShimmer } from '../../../../components/ui/text-shimmer';

type WorkRunProps = {
  icon: ComponentType<{ className?: string }>;
  label: string;
  /** The step the agent is on right now: its label is live, so it shimmers. */
  isActive: boolean;
  failedCount: number;
  /** Built only when expanded, so a folded run costs one row. */
  renderBody: () => ReactNode;
};

/** One row standing in for a run of consecutive steps; expanding it shows their full cards. */
export function WorkRun({ icon: Icon, label, isActive, failedCount, renderBody }: WorkRunProps) {
  const [isExpanded, setIsExpanded] = useState(false);
  return (
    <div data-work-run>
      <Button
        variant="ghost"
        size="auto"
        aria-expanded={isExpanded}
        onClick={() => setIsExpanded((expanded) => !expanded)}
        className="w-full min-w-0 justify-start gap-1.5 rounded-md px-2 py-0.5 text-left text-xs font-normal text-muted-foreground"
      >
        <Icon className="size-3.5 shrink-0" />
        {isActive ? (
          <TextShimmer as="span" duration={1.2} className="min-w-0 truncate text-xs">
            {label}
          </TextShimmer>
        ) : (
          <span className="min-w-0 truncate">{label}</span>
        )}
        {failedCount > 0 && (
          <span className="shrink-0 text-destructive">· {failedCount} failed</span>
        )}
        <ExpandIcon expanded={isExpanded} className="ml-auto shrink-0" />
      </Button>
      {isExpanded && <div className="mt-1 space-y-1.5">{renderBody()}</div>}
    </div>
  );
}
