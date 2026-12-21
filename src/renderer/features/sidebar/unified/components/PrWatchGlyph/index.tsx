import { Button } from '@benord-labs/frink-primitives';
import { useAtomValue } from 'jotai';
import { GitMerge, GitPullRequest, GitPullRequestClosed } from 'lucide-react';
import { Fragment, memo } from 'react';
import { toast } from 'sonner';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { type PrWatchTone, prWatchGroupView } from '@/lib/agent-chat/pr-watch/look';
import {
  openPrWatchLink,
  prWatchesByChatAtom,
  setPrWatching,
} from '@/lib/agent-chat/pr-watch/store';
import { cn } from '@/lib/utils';

const TONES: Record<PrWatchTone, string> = {
  muted: 'text-muted-foreground',
  amber: 'text-amber-500',
  green: 'text-emerald-500',
  purple: 'text-violet-500',
  red: 'text-red-500',
};
const ICONS = { open: GitPullRequest, merged: GitMerge, closed: GitPullRequestClosed };

function setWatching(id: string, watching: boolean): void {
  setPrWatching(id, watching).catch((error: Error) => toast.error(error.message));
}

/** The sidebar's view of the pull requests a chat watches, with Open, Stop and Resume for each.
 *  Static on purpose: an animated icon in the always-visible sidebar repaints the page every frame. */
export const PrWatchGlyph = memo(function PrWatchGlyph({ chatId }: { chatId: string }) {
  const watches = useAtomValue(prWatchesByChatAtom).get(chatId);
  if (!watches?.length) return null;
  const group = prWatchGroupView(watches);
  const Icon = ICONS[group.lead.icon];
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="xs"
              iconOnly
              aria-label={group.title}
              className={cn(
                'shrink-0',
                // Still focusable when quiet, so the keyboard reaches Watch again too.
                group.quiet &&
                  'opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 data-[state=open]:opacity-100',
              )}
            >
              <Icon className={cn('size-3.5', TONES[group.lead.tone])} aria-hidden />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side="right" className="max-w-72 whitespace-pre-line text-xs">
          {group.title}
        </TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end" className="w-60">
        {group.items.map((item, index) => (
          <Fragment key={item.watch.id}>
            {index > 0 && <DropdownMenuSeparator />}
            <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
              {item.title}
            </DropdownMenuLabel>
            <DropdownMenuItem onSelect={() => void openPrWatchLink(chatId, item.watch.prUrl)}>
              Open PR #{item.number}
            </DropdownMenuItem>
            {item.canStop && (
              <DropdownMenuItem onSelect={() => setWatching(item.watch.id, false)}>
                Stop watching
              </DropdownMenuItem>
            )}
            {item.resumeLabel && (
              <DropdownMenuItem onSelect={() => setWatching(item.watch.id, true)}>
                {item.resumeLabel}
              </DropdownMenuItem>
            )}
          </Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
});
