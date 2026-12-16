import { Button } from '@benord-labs/frink-primitives';
import { useAtomValue } from 'jotai';
import { GitMerge, GitPullRequest, GitPullRequestClosed } from 'lucide-react';
import { memo } from 'react';
import { toast } from 'sonner';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { type PrWatchTone, prWatchView } from '@/lib/agent-chat/pr-watch/look';
import { prWatchesByChatAtom, setPrWatching } from '@/lib/agent-chat/pr-watch/store';
import { cn } from '@/lib/utils';
import { isAllowedShellOpenExternalUrl } from '../../../../../../shared/shell-external-url';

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

/** The sidebar's view of a chat's watched pull request, with Open, Stop and Resume. Static on
 *  purpose: an animated icon in the always-visible sidebar repaints the page every frame. */
export const PrWatchGlyph = memo(function PrWatchGlyph({ chatId }: { chatId: string }) {
  const watch = useAtomValue(prWatchesByChatAtom).get(chatId);
  if (!watch) return null;
  const view = prWatchView(watch);
  const Icon = ICONS[view.icon];
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="xs"
              iconOnly
              aria-label={view.title}
              className={cn('shrink-0', view.quiet && 'hidden group-hover:inline-flex')}
            >
              <Icon className={cn('size-3.5', TONES[view.tone])} aria-hidden />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent side="right" className="max-w-72 text-xs">
          {view.title}
        </TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end" className="w-48">
        {isAllowedShellOpenExternalUrl(watch.prUrl) && (
          <DropdownMenuItem asChild>
            <a href={watch.prUrl} target="_blank" rel="noopener noreferrer">
              Open PR #{watch.snapshot?.number}
            </a>
          </DropdownMenuItem>
        )}
        {view.canStop && (
          <DropdownMenuItem onClick={() => setWatching(watch.id, false)}>
            Stop watching
          </DropdownMenuItem>
        )}
        {view.resumeLabel && (
          <DropdownMenuItem onClick={() => setWatching(watch.id, true)}>
            {view.resumeLabel}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
});
