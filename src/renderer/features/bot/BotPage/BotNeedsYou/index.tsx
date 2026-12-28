import { Button, Input } from '@benord-labs/frink-primitives';
import { type FormEvent, type ReactElement, useState } from 'react';
import type { BotJob } from '../../../../../shared/types/bot';
import { useBotChange } from '@/lib/bot/use-bot';
import type { OpenJob } from '@/lib/bot/use-open-job';
import { trpc } from '@/lib/trpc';
import { BotSection } from '../BotSection';

type JobProps = { job: BotJob; onOpen: OpenJob };

function CancelButton({ id, label }: { id: string; label: string }) {
  const cancel = trpc.bot.cancel.useMutation(useBotChange());
  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      loading={cancel.isPending}
      onClick={() => cancel.mutate({ id })}
    >
      {label}
    </Button>
  );
}

/** An app asked for a job, and its owner says yes to each one. */
function WaitingJob({ job: { id } }: Pick<JobProps, 'job'>) {
  const allow = trpc.bot.allow.useMutation(useBotChange());
  return (
    <div className="mt-3 flex items-center gap-2">
      <Button size="sm" loading={allow.isPending} onClick={() => allow.mutate({ id })}>
        Allow
      </Button>
      <CancelButton id={id} label="Don't do it" />
    </div>
  );
}

/** The bot stopped at a login, a check or a warning, which the owner deals with on the page itself. */
function PageJob({ job: { id, subChatId }, onOpen }: JobProps) {
  const answer = trpc.bot.answer.useMutation(useBotChange());
  return (
    <>
      <p className="mt-2 text-xs text-muted-foreground">
        Do it on the page itself. Never type a password into Frink's chat.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {subChatId && (
          <Button size="sm" onClick={() => onOpen(subChatId, 'page')}>
            Open the page
          </Button>
        )}
        <Button
          variant="secondary"
          size="sm"
          loading={answer.isPending}
          onClick={() => answer.mutate({ id, text: "I'm done" })}
        >
          I'm done
        </Button>
        <CancelButton id={id} label="Stop" />
      </div>
    </>
  );
}

/** The bot asks something the owner can answer in words. */
function QuestionJob({ job: { id, subChatId }, onOpen }: JobProps) {
  const [text, setText] = useState('');
  const answer = trpc.bot.answer.useMutation(useBotChange());
  const onSubmit = (event: FormEvent): void => {
    event.preventDefault();
    if (text.trim()) answer.mutate({ id, text: text.trim() });
  };
  return (
    <form className="mt-3 flex flex-wrap items-center gap-2" onSubmit={onSubmit}>
      <Input
        size="sm"
        className="min-w-48 flex-1"
        aria-label="Your answer"
        placeholder="Your answer"
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      <Button type="submit" size="sm" loading={answer.isPending} disabled={!text.trim()}>
        Send
      </Button>
      {subChatId && (
        <Button type="button" variant="secondary" size="sm" onClick={() => onOpen(subChatId)}>
          Open its chat
        </Button>
      )}
      <CancelButton id={id} label="Stop" />
    </form>
  );
}

/** The bot stopped on something only the owner can settle. */
function AskingJob({ job, onOpen }: JobProps) {
  const Card = job.ask === 'question' ? QuestionJob : PageJob;
  return (
    <>
      <p className="mt-2 text-sm whitespace-pre-wrap text-foreground wrap-anywhere">
        {job.question}
      </p>
      <Card job={job} onOpen={onOpen} />
    </>
  );
}

type Props = { jobs: BotJob[]; onOpen: OpenJob };

/** Jobs that go no further until the owner says something. */
export function BotNeedsYou({ jobs, onOpen }: Props): ReactElement | null {
  if (jobs.length === 0) return null;
  return (
    <BotSection title="Needs you">
      <ul className="space-y-2">
        {jobs.map((job) => (
          <li key={job.id} className="glass-card rounded-xl border border-border/70 p-3">
            <p className="text-sm font-medium text-foreground wrap-anywhere">{job.title}</p>
            <p className="text-xs text-muted-foreground">
              {job.state === 'waiting' ? `${job.from.name} asks for this` : job.from.name}
            </p>
            {job.state === 'waiting' ? (
              <WaitingJob job={job} />
            ) : (
              <AskingJob job={job} onOpen={onOpen} />
            )}
          </li>
        ))}
      </ul>
    </BotSection>
  );
}
