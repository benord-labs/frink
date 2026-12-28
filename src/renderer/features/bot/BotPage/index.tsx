import { Button } from '@benord-labs/frink-primitives';
import { Pause, Play, X } from 'lucide-react';
import type { ReactElement, ReactNode } from 'react';
import type { BotState } from '../../../../shared/types/bot';
import {
  AGENTS_PAGE_COLUMN_CLASS,
  agentsPageHeaderClass,
} from '@/components/ChatAtmosphereSurface/constants';
import { Spinner } from '@/components/ui/spinner';
import { jobsNeedingOwner } from '@/lib/bot/bot-jobs';
import { useBot, useBotChange } from '@/lib/bot/use-bot';
import { useOpenJob } from '@/lib/bot/use-open-job';
import { trpc } from '@/lib/trpc';
import { BotApps } from './BotApps';
import { BotJobs } from './BotJobs';
import { BotMemory } from './BotMemory';
import { BotNeedsYou } from './BotNeedsYou';
import { BotRoutines } from './BotRoutines';

type Props = {
  onClose: () => void;
  onOpenChat: (chatId: string) => void;
  /** Opens the sidebar; absent while it is open. */
  sidebarTrigger?: ReactNode;
};

function PauseButton({ paused }: { paused: boolean }) {
  const setPaused = trpc.bot.setPaused.useMutation(useBotChange());
  return (
    <Button
      variant={paused ? 'primary' : 'secondary'}
      size="sm"
      loading={setPaused.isPending}
      onClick={() => setPaused.mutate({ paused: !paused })}
    >
      {paused ? (
        <Play className="size-3.5" aria-hidden />
      ) : (
        <Pause className="size-3.5" aria-hidden />
      )}
      {paused ? 'Resume' : 'Pause'}
    </Button>
  );
}

function BotSections({ bot, onOpenChat }: Pick<Props, 'onOpenChat'> & { bot: BotState }) {
  const { paused, jobs, routines, apps, memory } = bot;
  const openJob = useOpenJob(onOpenChat);
  const active = jobs.filter(({ state }) => state === 'running' || state === 'queued');
  const waiting = jobsNeedingOwner(jobs);
  const ended = jobs.filter((job) => !active.includes(job) && !waiting.includes(job));
  return (
    <div className="-mx-2 min-h-0 flex-1 space-y-7 overflow-y-auto px-2 pb-6 [scrollbar-gutter:stable]">
      {paused && (
        <p role="status" className="text-sm text-muted-foreground">
          The bot is paused. It starts nothing new until you resume it.
        </p>
      )}
      {jobs.length === 0 && (
        <p className="max-w-prose text-sm text-muted-foreground">
          Nothing yet. When one of your apps asks for something, or a routine is due, the bot does
          it in Frink's own browser and says here what happened.
        </p>
      )}
      <BotNeedsYou jobs={waiting} onOpen={openJob} />
      <BotJobs title="Running now" jobs={active} onOpen={openJob} />
      <BotJobs title="Recent" jobs={ended} onOpen={openJob} />
      <BotApps apps={apps} />
      <BotRoutines routines={routines} apps={apps} />
      <BotMemory memory={memory} />
    </div>
  );
}

/** Frink's bot: what it needs, what it is doing, what it did, and what it may do. */
export function BotPage({ onClose, onOpenChat, sidebarTrigger }: Props): ReactElement {
  const { data: bot, error, refetch } = useBot();
  return (
    <main className={AGENTS_PAGE_COLUMN_CLASS} data-agents-page aria-labelledby="bot-heading">
      <header className={agentsPageHeaderClass(Boolean(sidebarTrigger))}>
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {sidebarTrigger}
          <h1 id="bot-heading" className="truncate text-xl font-semibold text-foreground">
            Bot
          </h1>
        </div>
        {/* The header is a window drag region, so its controls must opt back out to stay clickable. */}
        <div className="no-drag flex shrink-0 items-center gap-1.5">
          {bot && <PauseButton paused={bot.paused} />}
          <Button
            variant="ghost"
            size="sm"
            iconOnly
            className="h-7 w-7 shrink-0"
            aria-label="Close Bot"
            onClick={onClose}
          >
            <X className="h-4 w-4" aria-hidden />
          </Button>
        </div>
      </header>
      <div className="flex min-h-0 flex-1 flex-col pt-4">
        {bot && <BotSections bot={bot} onOpenChat={onOpenChat} />}
        {!bot && !error && <Spinner className="m-auto size-5" label="Loading the bot" />}
        {!bot && error && (
          <div className="m-auto space-y-3 text-center text-sm text-muted-foreground">
            <p role="alert">{error.message}</p>
            <Button variant="secondary" size="sm" onClick={() => void refetch()}>
              Try again
            </Button>
          </div>
        )}
      </div>
    </main>
  );
}
