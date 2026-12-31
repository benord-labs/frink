import { Button } from '@benord-labs/frink-primitives';
import { Bell, Check, CircleAlert, Clock, Eye, X } from 'lucide-react';
import { type ReactElement, type ReactNode, useId, useState } from 'react';
import { asksOf, askWords } from '../../../../../shared/lib/bot/queue';
import { repliesAt } from '../../../../../shared/lib/bot/replies';
import type { BotItem, BotProfile, BotTask } from '../../../../../shared/types/bot';
import { BOT_NEEDS_DOT_CLASS, botAccentStyle } from '@/lib/bot/bot-colours';
import { comingWhen, pastWhen } from '@/lib/bot/bot-when';
import { cn } from '@/lib/utils';
import { BOT_ROW_CLASS, BotRow } from '../BotRow';

const ENDED_SHOWN = 8;
const ICON_CLASS = 'size-[18px] text-muted-foreground';

export type BotActivityProps = {
  /** Oldest first, as the engine gives them. */
  items: BotItem[];
  /** Soonest first. */
  tasks: BotTask[];
  /** Epoch ms that the times are read against. */
  now: number;
  /** Shows the item in the chat. */
  onOpenItem: (item: BotItem) => void;
  onStopTask: (task: BotTask) => void;
};

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="not-first:mt-3">
      <h3 className="px-2.5 pt-0.5 pb-1 text-[13px] leading-[22px] font-normal text-muted-foreground">
        {title}
      </h3>
      <ul>{children}</ul>
    </section>
  );
}

function NowRow({ item, onOpen }: { item: BotItem; onOpen: () => void }) {
  const isAsking = item.state === 'needs_you' || item.state === 'waiting';
  const next = item.beginsAt ? repliesAt(item.beginsAt) : 'Next';
  const dot = (
    <span
      className={cn(
        'size-2 rounded-full',
        isAsking ? BOT_NEEDS_DOT_CLASS : 'bg-(--bot)',
        item.state === 'running' && 'motion-safe:animate-pulse',
      )}
    />
  );
  return (
    <li>
      <BotRow
        icon={dot}
        label={isAsking ? askWords(item) : item.title}
        quiet={isAsking ? item.app?.name : item.state === 'queued' ? next : undefined}
        onClick={onOpen}
      />
    </li>
  );
}

/** Pressing it shows what exactly the bot will do. On hover or focus, the time makes way for Stop. */
function TaskRow({ task, now, onStop }: { task: BotTask; now: number; onStop: () => void }) {
  const [isOpen, setOpen] = useState(false);
  const detailId = useId();
  const isWatching = task.when.kind === 'every';
  const Icon = task.whenSays ? Bell : isWatching ? Eye : Clock;
  const at = task.nextAt ?? now;
  // The bot holds back what it set for itself, such as in the night.
  const isHeld = task.isOwn && at < now;
  const once = isHeld ? 'Waiting' : comingWhen(at, now);
  const time = isWatching ? 'Watching' : once;
  const when = task.nextAt === null ? 'Paused' : time;
  const says = task.isOwn ? 'I set this myself' : task.whenSays;
  return (
    <li className="group rounded-xl focus-within:bg-foreground/4 hover:bg-foreground/4">
      <div className={cn(BOT_ROW_CLASS, 'gap-0 px-0')}>
        <Button
          variant="ghost"
          size="auto"
          aria-expanded={isOpen}
          aria-controls={detailId}
          className={cn(
            BOT_ROW_CLASS,
            'min-w-0 flex-1 justify-start py-0 text-left font-normal tracking-normal hover:bg-transparent focus-visible:ring-inset focus-visible:ring-offset-0',
          )}
          onClick={() => setOpen(!isOpen)}
        >
          <span className="flex w-5 shrink-0 justify-center">
            <Icon className={ICON_CLASS} strokeWidth={1.75} aria-hidden />
          </span>
          <span className="min-w-0 flex-1 py-1.5">
            <span className="block truncate">{task.title}</span>
            {says && (
              <span className="block text-[13px] leading-[18px] whitespace-normal text-muted-foreground wrap-anywhere">
                {says}
              </span>
            )}
          </span>
        </Button>
        <span className="grid shrink-0 items-center justify-items-end pr-2.5 *:col-start-1 *:row-start-1">
          <span className="text-sm text-muted-foreground transition-opacity group-focus-within:opacity-0 group-hover:opacity-0 [@media(hover:none)]:opacity-0">
            {!task.whenSays && when}
          </span>
          <Button
            variant="ghost"
            size="auto"
            aria-label={`Stop: ${task.title}`}
            className="-mr-2 h-7 rounded-full px-2.5 py-0 text-sm font-normal tracking-normal opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 hover:bg-foreground/10 focus-visible:ring-inset focus-visible:ring-offset-0 [@media(hover:none)]:opacity-100"
            onClick={onStop}
          >
            Stop
          </Button>
        </span>
      </div>
      <p
        id={detailId}
        hidden={!isOpen}
        className="pr-2.5 pb-2.5 pl-[43px] text-sm leading-5 whitespace-pre-wrap text-muted-foreground wrap-anywhere"
      >
        {task.instructions}
      </p>
    </li>
  );
}

const ENDED_ICON = {
  done: <Check className={ICON_CLASS} strokeWidth={1.75} aria-hidden />,
  failed: (
    <CircleAlert className="size-[18px] text-destructive" strokeWidth={1.75} aria-label="Failed" />
  ),
  cancelled: <X className={ICON_CLASS} strokeWidth={1.75} aria-label="Stopped" />,
};
type EndState = keyof typeof ENDED_ICON;

type EndedProps = Pick<BotActivityProps, 'items' | 'now' | 'onOpenItem'> & {
  title: string;
  states: EndState[];
};

/** What is over, newest first. */
function Ended({ title, states, items, now, onOpenItem }: EndedProps) {
  const rows = states.flatMap((state) =>
    items.filter((item) => item.state === state).map((item) => ({ item, state })),
  );
  if (rows.length === 0) return null;
  const newest = rows.sort((a, b) => b.item.at - a.item.at).slice(0, ENDED_SHOWN);
  return (
    <Group title={title}>
      {newest.map(({ item, state }) => (
        <li key={item.id}>
          <BotRow
            icon={ENDED_ICON[state]}
            label={item.title}
            quiet={pastWhen(item.at, now)}
            onClick={() => onOpenItem(item)}
          />
        </li>
      ))}
    </Group>
  );
}

const isOver = ({ state }: BotItem): boolean => state in ENDED_ICON;

/** What it is on, what it will do, and what became of the rest. */
export function BotActivity({
  colour,
  items: all,
  tasks,
  now,
  onOpenItem,
  onStopTask,
}: BotActivityProps & { colour: BotProfile['colour'] }): ReactElement {
  // What an app told is nothing the bot did; it is in the chat.
  const items = all.filter(({ isNews }) => !isNews);
  if (items.length + tasks.length === 0) {
    return <p className="py-11 text-center text-sm text-muted-foreground">Nothing yet</p>;
  }
  const asks = asksOf(items);
  const open = items.filter((item) => !isOver(item) && !asks.includes(item));
  const ended = { items, now, onOpenItem };
  return (
    <div style={botAccentStyle(colour)}>
      {asks.length > 0 && (
        <Group title="Waiting for you">
          {asks.map((item) => (
            <NowRow key={item.id} item={item} onOpen={() => onOpenItem(item)} />
          ))}
        </Group>
      )}
      {open.length > 0 && (
        <Group title="Now">
          {open.map((item) => (
            <NowRow key={item.id} item={item} onOpen={() => onOpenItem(item)} />
          ))}
        </Group>
      )}
      {tasks.length > 0 && (
        <Group title="Coming up">
          {tasks.map((task) => (
            <TaskRow key={task.id} task={task} now={now} onStop={() => onStopTask(task)} />
          ))}
        </Group>
      )}
      <Ended title="Done" states={['done']} {...ended} />
      <Ended title="Not done" states={['failed', 'cancelled']} {...ended} />
    </div>
  );
}
