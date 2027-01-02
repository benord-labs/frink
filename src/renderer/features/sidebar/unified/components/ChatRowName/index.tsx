import { Tooltip, TooltipContent, TooltipTrigger } from '../../../../../components/ui/tooltip';
import { cn } from '../../../../../lib/utils';
import { formatShortTimeAgo } from '../../../../../lib/utils/format-time';
import { TIMING } from '../../constants';

type Props = {
  name: string;
  isGenerating: boolean;
  updatedAt: Date | null;
  /** What the chat asks, in its own words, while it waits for the person. */
  ask: string | undefined;
  isBesideActions: boolean;
};

/** A chat's name in the sidebar, and what it asks below. */
export function ChatRowName({ name, isGenerating, updatedAt, ask, isBesideActions }: Props) {
  return (
    <span className="min-w-0 flex-1 text-left">
      <span className="flex items-center gap-2">
        <Tooltip delayDuration={TIMING.TOOLTIP_DELAY_MS}>
          <TooltipTrigger asChild>
            <span
              className={cn(
                'min-w-0 flex-1 truncate text-sm',
                isGenerating && 'italic text-muted-foreground/80 motion-safe:animate-pulse',
              )}
            >
              {name}
            </span>
          </TooltipTrigger>
          <TooltipContent side="right" className="text-xs max-w-72 break-all">
            {name}
          </TooltipContent>
        </Tooltip>
        {/* Relative time — hidden at rest, revealed on hover/focus (the ladder's "power on engage"). */}
        {updatedAt && (
          <span className="hidden shrink-0 text-[11px] tabular-nums text-muted-foreground group-hover:inline group-focus-within:inline">
            {formatShortTimeAgo(updatedAt)}
          </span>
        )}
      </span>
      {/* It runs on under the row's buttons, which stay beside the name. */}
      {ask && (
        <span
          className={cn(
            'line-clamp-2 text-xs font-normal text-muted-foreground',
            isBesideActions && '-mr-8',
          )}
          title={ask}
        >
          <span className="sr-only">Asks you: </span>
          {ask}
        </span>
      )}
    </span>
  );
}
