import { Button } from '@benord-labs/frink-primitives';
import { CornerDownLeft } from 'lucide-react';
import { type ReactElement, useRef } from 'react';
import { Kbd } from '@/components/ui/kbd';
import { Skeleton } from '@/components/ui/skeleton';
import { answerText, briefHeadline } from '@/lib/brief/brief-text';
import { onBriefKey } from '@/lib/brief/on-brief-key';
import { type BriefPanelState, useBriefPanel } from '@/lib/brief/use-brief-panel';
import { useAnswerFocus, useBriefHeight } from '@/lib/brief/use-brief-window';
import { overlayGlass } from '@/lib/overlay-styles';
import { cn } from '@/lib/utils';
import { isMacOS } from '@/lib/utils/platform';
import type { Brief, BriefRow } from '../../../../shared/types/brief';
import { BoxReply } from './BoxReply';
import { BriefLines } from './BriefLines';
import { BriefRowItem } from './BriefRowItem';
import { UnfinishedRows } from './UnfinishedRows';

/** What needs the person, answered in place. Fills its own small window. */
export function BriefPanel(): ReactElement {
  const panel = useBriefPanel();
  const root = useRef<HTMLElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useBriefHeight(root, scroller);
  useAnswerFocus(input);

  const brief = panel.query.data;
  const headline = brief && briefHeadline(brief, panel.waitingCount);
  return (
    <main
      ref={root}
      aria-label="What needs you"
      onKeyDown={(event) => onBriefKey(event, panel)}
      onClick={() => input.current?.focus()}
      className={cn(
        'flex max-h-screen flex-col overflow-hidden rounded-2xl border text-sm text-foreground',
        overlayGlass,
        // Nothing can blur the other apps behind this window, so its glass is always solid.
        '[--glass-opacity:100%]',
      )}
    >
      <h1 className="px-5 pt-5 pb-2 text-xl leading-snug font-semibold tracking-tight">
        {headline?.lead ?? (panel.query.isError ? 'Something went wrong.' : 'One moment.')}{' '}
        <span className="text-muted-foreground">
          {headline?.rest ?? (panel.query.isError ? '' : 'Looking through your chats.')}
        </span>
      </h1>
      <div ref={scroller} className="min-h-0 overflow-y-auto px-2">
        <div className="pb-2">
          {brief ? (
            <BriefBody brief={brief} panel={panel} />
          ) : panel.query.isError ? (
            <div className="px-3 pb-2">
              <p className="mb-3 text-muted-foreground">Frink could not read your chats.</p>
              <Button variant="secondary" onClick={() => void panel.query.refetch()}>
                Try again
              </Button>
            </div>
          ) : (
            <LoadingRows />
          )}
        </div>
      </div>
      <AnswerBox panel={panel} inputRef={input} />
      <Announcements panel={panel} />
    </main>
  );
}

/** Fades in late, so a brief that is ready at once never flashes it. */
function LoadingRows(): ReactElement {
  return (
    <div
      aria-hidden
      className="space-y-4 px-3 py-3 delay-200 fill-mode-backwards motion-safe:animate-in motion-safe:fade-in"
    >
      {['w-3/5', 'w-1/2', 'w-2/3'].map((width) => (
        <div key={width} className="space-y-2">
          <Skeleton className={cn('h-3.5 motion-reduce:animate-none', width)} />
          <Skeleton className="h-3 w-1/3 motion-reduce:animate-none" />
        </div>
      ))}
    </div>
  );
}

function BriefBody({ brief, panel }: { brief: Brief; panel: BriefPanelState }): ReactElement {
  const { needs, older, olderOpen, waitingCount, showOlder, open } = panel;
  return (
    <>
      <Rows label="Needs you" rows={needs} panel={panel} writing={brief.writing} />
      {olderOpen ? (
        <Rows label="Older questions" rows={older} panel={panel} writing={brief.writing} />
      ) : (
        <Button variant="ghost" className="mt-1 px-3" onClick={showOlder}>
          Show older questions
        </Button>
      )}
      {olderOpen && older.length === 0 && (
        <p className="px-3 py-2 text-xs text-muted-foreground">
          {panel.query.isPlaceholderData ? 'Looking for older questions.' : 'No older questions.'}
        </p>
      )}
      {waitingCount === 0 && panel.reply?.kind !== 'running' && (
        <BriefLines label="Working" lines={brief.working} onOpen={open} />
      )}
      <BriefLines label="Finished" lines={brief.finished} onOpen={open} />
      <UnfinishedRows panel={panel} />
      <BriefLines label="Nothing new" lines={brief.quiet} onOpen={open} />
    </>
  );
}

type RowsProps = { label: string; rows: BriefRow[]; panel: BriefPanelState; writing: boolean };

function Rows({ label, rows, panel, writing }: RowsProps): ReactElement | null {
  if (rows.length === 0) return null;
  return (
    <section aria-label={label}>
      <h2 className="px-3 pt-2 pb-1 text-xs text-muted-foreground">{label}</h2>
      <ul>
        {rows.map((row) => (
          <BriefRowItem key={row.key} row={row} panel={panel} writing={writing} />
        ))}
      </ul>
    </section>
  );
}

type AnswerBoxProps = {
  panel: BriefPanelState;
  inputRef: React.RefObject<HTMLInputElement | null>;
};

function AnswerBox({ panel, inputRef }: AnswerBoxProps): ReactElement {
  const { selected, draft } = panel;
  const canAnswer = selected !== null && selected.kind !== 'review';
  const placeholder =
    panel.waiting.length > 1
      ? 'Answer one chat or several, or ask what’s running'
      : canAnswer
        ? 'Answer in your own words'
        : selected
          ? 'Open this one in Frink to answer it'
          : 'Nothing to answer';
  return (
    <div className="border-t border-border/60">
      <BoxReply panel={panel} />
      <div className="flex items-center gap-2 py-3 pr-3 pl-5">
        <input
          ref={inputRef}
          autoFocus
          autoComplete="off"
          aria-label={canAnswer ? `Your answer to: ${selected.title}` : placeholder}
          placeholder={placeholder}
          value={draft}
          onChange={(event) => panel.setDraft(event.target.value)}
          className="h-7 min-w-0 flex-1 bg-transparent text-sm outline-hidden placeholder:text-muted-foreground"
        />
        <Button
          variant="ghost"
          iconOnly
          aria-label="Send"
          disabled={!draft.trim() && !(canAnswer && selected.options.length)}
          onClick={panel.submit}
        >
          <CornerDownLeft className="size-4" />
        </Button>
      </div>
      <KeyHints />
    </div>
  );
}

function KeyHints(): ReactElement {
  const hints = [
    ['↑ ↓', 'move'],
    ['← →', 'choose'],
    ['↵', 'send'],
    [isMacOS() ? '⌘↵' : 'Ctrl+↵', 'open chat'],
    ['Esc', 'close'],
  ];
  return (
    <div aria-hidden className="flex flex-wrap gap-4 px-5 pb-3 text-xs text-muted-foreground">
      {hints.map(([keys, does]) => (
        <span key={does} className="flex items-center gap-1.5">
          <Kbd className="text-muted-foreground normal-case">{keys}</Kbd>
          {does}
        </span>
      ))}
    </div>
  );
}

/** Says aloud what sighted people see change: which question is open, and what became of an answer. */
function Announcements({ panel }: { panel: BriefPanelState }): ReactElement {
  const { selected, option, draft, lastAnswer } = panel;
  const suggested = !draft && selected?.kind !== 'review' && selected?.options[option];
  return (
    <>
      <p role="status" className="sr-only">
        {lastAnswer && answerText(lastAnswer)}
      </p>
      <p role="status" className="sr-only">
        {selected?.title}
        {suggested && ` Suggested answer: ${suggested}`}
      </p>
    </>
  );
}
