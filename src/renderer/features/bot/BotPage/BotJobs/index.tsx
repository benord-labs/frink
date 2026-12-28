import { ActivityRow, type ActivityRowState, Button } from '@benord-labs/frink-primitives';
import { AppWindow, Clock3 } from 'lucide-react';
import type { ReactElement } from 'react';
import type { BotJob, BotJobState } from '../../../../../shared/types/bot';
import { useBotChange } from '@/lib/bot/use-bot';
import { trpc } from '@/lib/trpc';
import { formatShortTimeAgo } from '@/lib/utils/format-time';
import { BotSection } from '../BotSection';

const STATES: Record<BotJobState, { row: ActivityRowState; label: string }> = {
  waiting: { row: 'warning', label: 'Waiting for your yes' },
  queued: { row: 'neutral', label: 'Waiting its turn' },
  running: { row: 'running', label: 'Working on it' },
  needs_you: { row: 'warning', label: 'Waiting for your answer' },
  done: { row: 'success', label: 'Done' },
  failed: { row: 'error', label: "Didn't work" },
  cancelled: { row: 'neutral', label: 'Stopped' },
};

function StopButton({ job: { id, title } }: { job: BotJob }) {
  const cancel = trpc.bot.cancel.useMutation(useBotChange());
  return (
    <Button
      variant="secondary"
      size="xs"
      className="text-xs"
      aria-label={`Stop: ${title}`}
      loading={cancel.isPending}
      onClick={() => cancel.mutate({ id })}
    >
      Stop
    </Button>
  );
}

type JobRowProps = { job: BotJob; onOpen: (subChatId: string) => void };

function JobRow({ job, onOpen }: JobRowProps) {
  const { title, from, state, summary, subChatId } = job;
  const isActive = state === 'running' || state === 'queued';
  const { row, label } = STATES[state];
  const said = summary ? `${label}. ${summary}` : label;
  return (
    <ActivityRow
      leading={from.kind === 'app' ? <AppWindow /> : <Clock3 />}
      state={row}
      statusLabel={label}
      pulse={state === 'running'}
      title={title}
      description={
        <span className="line-clamp-4 whitespace-normal wrap-anywhere">
          {from.name} · {said}
        </span>
      }
      trailing={formatShortTimeAgo(new Date(job.endedAt ?? job.startedAt ?? job.createdAt))}
      actions={
        <>
          {subChatId && (
            <Button
              variant="ghost"
              size="xs"
              className="text-xs"
              aria-label={`${isActive ? 'Watch' : 'See what it did'}: ${title}`}
              onClick={() => onOpen(subChatId)}
            >
              {isActive ? 'Watch' : 'See what it did'}
            </Button>
          )}
          {isActive && <StopButton job={job} />}
        </>
      }
    />
  );
}

type Props = { title: string; jobs: BotJob[]; onOpen: (subChatId: string) => void };

/** Jobs under way, or ones that ended with what happened. */
export function BotJobs({ title, jobs, onOpen }: Props): ReactElement | null {
  if (jobs.length === 0) return null;
  return (
    <BotSection title={title}>
      <ul>
        {jobs.map((job) => (
          <JobRow key={job.id} job={job} onOpen={onOpen} />
        ))}
      </ul>
    </BotSection>
  );
}
