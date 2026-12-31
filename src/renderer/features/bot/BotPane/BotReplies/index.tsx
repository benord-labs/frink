import { type ReactElement, type ReactNode, useEffect, useRef, useState } from 'react';
import {
  type BotReplyTimes,
  QUIET_HOURS,
  REPLY_WORDS,
  SEND_WORDS,
  secondsIn,
  timeIn,
} from '../../../../../shared/lib/bot/replies';
import { Switch } from '@/components/ui/switch';

export type BotRepliesProps = {
  replyTimes: BotReplyTimes;
  onReplyTimes: (times: BotReplyTimes) => void;
  asksToSend: boolean;
  onAsksToSend: (on: boolean) => void;
};

type BoxProps<T> = {
  label: string;
  value: T;
  /** What was typed, or null for what makes no sense: the box then keeps what it had. */
  read: (text: string) => T | null;
  onChange: (value: T) => void;
};

/** Saved once they are done typing in it, or leave. */
function Box<T extends string | number>({ label, value, read, onChange }: BoxProps<T>) {
  const [draft, setDraft] = useState<string | null>(null);
  const save = useRef(() => {});
  save.current = () => {
    const next = draft === null ? null : read(draft);
    setDraft(null);
    if (next !== null && next !== value) onChange(next);
  };
  useEffect(() => () => save.current(), []);
  return (
    <input
      aria-label={label}
      inputMode="numeric"
      value={draft ?? value}
      className="h-9 w-[68px] rounded-xl bg-foreground/4 text-center text-[15px] text-foreground tabular-nums outline-none inset-ring inset-ring-transparent focus:inset-ring-foreground/20"
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => save.current()}
      onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
    />
  );
}

const Row = ({ children }: { children: ReactNode }) => (
  <div className="flex items-center gap-2.5 text-[15px] text-muted-foreground">{children}</div>
);

/** When it answers people for an app, and whether the person sees messages first. */
export function BotReplies(props: BotRepliesProps): ReactElement {
  const { replyTimes, onReplyTimes, asksToSend, onAsksToSend } = props;
  const { wait, quiet } = replyTimes;
  // Switched off and on again, the hours are the ones they had.
  const [hours, setHours] = useState(quiet ?? QUIET_HOURS);
  const setQuiet = (next: BotReplyTimes['quiet']): void => {
    setHours(next ?? quiet ?? hours);
    onReplyTimes({ wait, quiet: next });
  };
  const setWait = (part: Partial<BotReplyTimes['wait']>): void =>
    onReplyTimes({ wait: { ...wait, ...part }, quiet });
  return (
    <div className="space-y-6 px-2.5 text-[15px] text-foreground">
      <div className="space-y-2.5">
        <h4 className="font-normal">{REPLY_WORDS.wait}</h4>
        <Row>
          <Box
            label="Shortest wait"
            value={wait.from}
            read={secondsIn}
            onChange={(from) => setWait({ from })}
          />
          to
          <Box
            label="Longest wait"
            value={wait.to}
            read={secondsIn}
            onChange={(to) => setWait({ to })}
          />
          {REPLY_WORDS.unit}
        </Row>
      </div>
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h4 className="font-normal">{REPLY_WORDS.quiet}</h4>
          <Switch
            aria-label={REPLY_WORDS.quiet}
            checked={quiet !== null}
            onCheckedChange={(on) => setQuiet(on ? hours : null)}
          />
        </div>
        {quiet && (
          <Row>
            <Box
              label="Quiet from"
              value={quiet.from}
              read={timeIn}
              onChange={(from) => setQuiet({ ...quiet, from })}
            />
            to
            <Box
              label="Quiet until"
              value={quiet.to}
              read={timeIn}
              onChange={(to) => setQuiet({ ...quiet, to })}
            />
          </Row>
        )}
      </div>
      <p className="text-sm leading-5 text-muted-foreground">{REPLY_WORDS.note}</p>
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h4 className="font-normal">{SEND_WORDS.title}</h4>
          <Switch
            aria-label={SEND_WORDS.title}
            checked={asksToSend}
            onCheckedChange={onAsksToSend}
          />
        </div>
        <p className="text-sm leading-5 text-muted-foreground">{SEND_WORDS.note}</p>
      </div>
    </div>
  );
}
