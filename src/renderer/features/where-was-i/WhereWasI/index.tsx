import { Button, Input } from '@benord-labs/frink-primitives';
import { X } from 'lucide-react';
import { type ReactElement, type ReactNode, useDeferredValue, useState } from 'react';
import type { Activity, NoticedPage } from '../../../../shared/types/noticed';
import {
  AGENTS_PAGE_COLUMN_CLASS,
  agentsPageHeaderClass,
} from '@/components/ChatAtmosphereSurface/constants';
import { useBotSummary } from '@/lib/bot/use-bot-summary';
import { useKeptFocus } from '@/lib/hooks/kept-focus';
import { useNoticedSwitch } from '@/lib/noticed/use-noticed';
import { trpc } from '@/lib/trpc';
import { ActivityRow } from '../ActivityRow';
import { Lookup, Stretches } from '../Lookup';
import { NeverReadList } from '../NeverRead';
import { SWITCH_WORDS_ID, SwitchBar } from '../SwitchBar';

const IN_FRONT = 'In front now';
const ENDED: Record<Activity['ended'], string> = {
  unfinished: 'Left open',
  unknown: 'Might still be open',
  'nothing open': 'No sign of anything left open',
};
const GROUPS = [ENDED.unfinished, IN_FRONT, ENDED.unknown, ENDED['nothing open']];
/** What is still in front wasn't left at all. */
const groupOf = ({ isInFront, ended }: Activity): string => (isInFront ? IN_FRONT : ENDED[ended]);

/** Enough to recognise the last hour or so; the rest is a press away, so what was left open stands out. */
const FEW = 5;

type RowsProps = {
  rows: Activity[];
  now: number;
  most: number;
  open: string[];
  onToggle: (id: string) => void;
};

function Rows({ rows, now, most, open, onToggle }: RowsProps): ReactElement {
  const [isAll, setAll] = useState(false);
  const more = Math.max(rows.length - most, 0);
  return (
    <>
      <ul>
        {(isAll ? rows : rows.slice(0, most)).map((activity) => (
          <ActivityRow
            key={activity.id}
            activity={activity}
            now={now}
            isOpen={open.includes(activity.id)}
            onToggle={() => onToggle(activity.id)}
          />
        ))}
      </ul>
      {more > 0 && (
        <Button
          variant="ghost"
          className="h-7 px-2.5 text-xs font-normal text-muted-foreground hover:text-foreground"
          onClick={() => setAll(!isAll)}
        >
          {isAll ? 'Show fewer' : `Show ${more} more`}
        </Button>
      )}
    </>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }): ReactElement {
  return (
    <section aria-label={title}>
      <h2 className="px-2.5 text-xs text-muted-foreground">{title}</h2>
      {children}
    </section>
  );
}

function Day({ page: { activities, gaps, now } }: { page: NoticedPage }): ReactElement {
  // Kept here, as a line moves to another group when more is known about it.
  const [open, setOpen] = useState<string[]>([]);
  const toggle = (id: string): void =>
    setOpen((ids) => (ids.includes(id) ? ids.filter((each) => each !== id) : [...ids, id]));
  if (activities.length + gaps.length === 0)
    return <p className="px-2.5 text-sm text-muted-foreground">Nothing seen yet.</p>;
  return (
    <>
      {GROUPS.map((title) => {
        const rows = activities.filter((each) => groupOf(each) === title);
        return rows.length === 0 ? null : (
          <Group key={title} title={title}>
            <Rows
              rows={rows}
              now={now}
              most={title === ENDED.unfinished ? Infinity : FEW}
              open={open}
              onToggle={toggle}
            />
          </Group>
        );
      })}
      {gaps.length > 0 && (
        <Group title="Nothing was read">
          <Stretches stretches={gaps} now={now} />
        </Group>
      )}
    </>
  );
}

/** What it does and what it doesn't, before the owner turns it on and after. */
function Promises({ bot, madeUpSpeed }: { bot: string; madeUpSpeed: number | null }): ReactElement {
  return (
    <div className="flex flex-col gap-1.5 px-2.5 text-xs text-muted-foreground">
      {madeUpSpeed && (
        <p>
          This is a made-up day, 22 June, played {madeUpSpeed} times as fast: your own screen isn't
          read. Pauses and forgetting go by its clock too.
        </p>
      )}
      <p>
        It reads the words in the window in front, never what you type in a password field, and
        never a private window. It keeps them for a day at most, only until Frink closes, and they
        don't leave this Mac. Pause it while you talk to someone who hasn't agreed to this.
      </p>
      <p>
        {bot} can't answer this in the chat. {bot} thinks with an online model, so what was on your
        screen isn't given to {bot}. This page works it out by itself, without AI, and says so when
        it can't tell.
      </p>
    </div>
  );
}

type Props = { onClose: () => void; sidebarTrigger?: ReactNode };

/** What the owner was doing, where they left it, and what tells that. */
export function WhereWasI({ onClose, sidebarTrigger }: Props): ReactElement | null {
  const utils = trpc.useUtils();
  // Working it out takes a while after a long day, so only when there is something new.
  const known = useNoticedSwitch(() => void utils.noticed.invalidate());
  const keepsFocus = useKeptFocus(SWITCH_WORDS_ID);
  const { profile } = useBotSummary();
  const [text, setText] = useState('');
  const query = useDeferredValue(text.trim());
  // What was seen is kept in this window no longer than it shows.
  const { data: page, error } = trpc.noticed.page.useQuery(undefined, {
    enabled: known !== null,
    gcTime: 0,
    // Its clock goes on when nothing new is seen.
    refetchInterval: 60_000,
  });
  if (!known) return null;
  const { state, madeUpSpeed, failed = error?.message } = known;
  const hasDay = page && (state.is !== 'off' || page.activities.length + page.gaps.length > 0);
  return (
    <main
      className={AGENTS_PAGE_COLUMN_CLASS}
      data-agents-page
      aria-labelledby="where-was-i"
      {...keepsFocus}
    >
      <header className={agentsPageHeaderClass(Boolean(sidebarTrigger))}>
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {sidebarTrigger}
          <h1 id="where-was-i" className="truncate text-xl font-semibold text-foreground">
            Where was I
          </h1>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          iconOnly
          aria-label="Close"
          className="no-drag h-7 w-7 text-muted-foreground hover:text-foreground"
          onClick={onClose}
        >
          <X className="h-4 w-4" />
        </Button>
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto pt-4 pb-6">
        <div className="px-2.5">
          <SwitchBar state={state} hasDay={Boolean(hasDay)} />
          {failed && (
            <p role="alert" className="text-sm text-foreground">
              That didn't work. {failed}
            </p>
          )}
        </div>
        {hasDay && (
          <>
            <Input
              type="search"
              aria-label="Look something up"
              placeholder="Look up a word, or a time like 11:49"
              // The router takes no more.
              maxLength={200}
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
            {query ? <Lookup query={query} now={page.now} /> : <Day page={page} />}
          </>
        )}
        {page && (
          <div className="px-2.5">
            <NeverReadList {...page.blocked} />
          </div>
        )}
        <Promises bot={profile.name} madeUpSpeed={madeUpSpeed} />
      </div>
    </main>
  );
}
