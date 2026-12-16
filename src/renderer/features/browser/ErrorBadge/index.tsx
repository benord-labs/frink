import { Button } from '@benord-labs/frink-primitives';
import { CircleAlert } from 'lucide-react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

type ErrorBadgeProps = { count: number; onSend: () => void };

/** The page's unread console and network errors; a click hands them to the composer. */
export function ErrorBadge({ count, onSend }: ErrorBadgeProps) {
  if (count <= 0) return null;
  const label = count === 1 ? '1 page error' : `${count} page errors`;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          onClick={onSend}
          aria-label={`${label}. Add to your message`}
          className="h-6 shrink-0 gap-1 rounded-md px-1.5 text-xs tabular-nums text-destructive hover:text-destructive"
        >
          <CircleAlert className="size-4" aria-hidden />
          {count > 99 ? '99+' : count}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top">{label} · click to add them to your message</TooltipContent>
    </Tooltip>
  );
}
