import { Button } from '@benord-labs/frink-primitives';
import { CornerDownLeft } from 'lucide-react';
import { type ReactElement, useRef } from 'react';
import { Kbd } from '@/components/ui/kbd';
import { Skeleton } from '@/components/ui/skeleton';
import { answerText } from '@/lib/brief/brief-text';
import { onBriefKey } from '@/lib/brief/on-brief-key';
import { useDropOldFailure } from '@/lib/brief/recap/use-drop-old-failure';
import { type BriefPanelState, useBriefPanel } from '@/lib/brief/use-brief-panel';
import { useAnswerFocus, useBriefHeight } from '@/lib/brief/use-brief-window';
import { overlayGlass } from '@/lib/overlay-styles';
import { cn } from '@/lib/utils';
import { isMacOS } from '@/lib/utils/platform';
import type { Brief, BriefRow } from '../../../../shared/types/brief';
import { BoxReply } from './BoxReply';
import { BriefLines } from './BriefLines';
import { BriefRowItem } from './BriefRowItem';
import { LookProblem } from './LookProblem';
import { LookSends } from './LookSends';
import { LookView } from './LookView';
import { RecapControls, RecapNotes } from './RecapControls';
import { RecapSection } from './RecapSection';
import { UnfinishedRows } from './UnfinishedRows';

/** What needs the person, answered in place. Fills its own small window. */
export function BriefPanel(): ReactElement {
  const panel = useBriefPanel();
  const root = useRef<HTMLElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useBriefHeight(root, scroller);
  useAnswerFocus(input);
  useDropOldFailure(panel.recap);

  const headline = headlineOf(panel);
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
      <div className="flex items-start gap-3 pt-5 pr-3 pb-2 pl-5">
        <h1 className="min-w-0 flex-1 text-xl leading-snug font-semibold tracking-tight text-balance">
          {headline.lead} <span className="text-muted-foreground">{headline.rest}</span>
        </h1>
        {!panel.look.picture && <RecapControls recap={panel.recap} />}
      </div>
      {!panel.look.picture && (
        <RecapNotes
          recap={panel.recap}
          onOpenVoiceSettings={() => panel.open({ view: 'voice-settings' })}
        />
      )}
      <div ref={scroller} className="min-h-0 overflow-y-auto px-2">
        <div className="pb-2">
          <LookSends look={panel.look} />
          {panel.look.picture ? (
            <LookView look={panel.look} picture={panel.look.picture} />
          ) : (
            <BriefRows panel={panel} />
          )}
        </div>
      </div>
      <AnswerBox panel={panel} inputRef={input} />
      <Announcements panel={panel} />
    </main>
  );
}

function headlineOf({ look, query, headline }: BriefPanelState) {
  if (look.picture) return { lead: 'What do you want to ask?', rest: '' };
  if (headline) return headline;
  if (query.isError) return { lead: 'Something went wrong.', rest: '' };
  return { lead: 'One moment.', rest: 'Looking through your chats.' };
}

function BriefRows({ panel }: { panel: BriefPanelState }): ReactElement {
  const { data, isError, refetch } = panel.query;
  if (data) return <BriefBody brief={data} panel={panel} />;
  if (!isError) return <LoadingRows />;
  return (
    <div className="px-3 pb-2">
      <p className="mb-3 text-muted-foreground">Frink could not read your chats.</p>
      <Button variant="secondary" onClick={() => void refetch()}>
        Try again
      </Button>
    </div>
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
  const { needs, older, olderOpen, waitingCount, showOlder, open, recap } = panel;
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
      <RecapSection panel={panel} />
      {(waitingCount === 0 || recap.recap) && panel.reply?.kind !== 'running' && (
        <BriefLines
          label="Working"
          lines={brief.working}
          onOpen={open}
          playingKey={recap.playingKey}
        />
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

/** What the box is for now: words about a picture, or an answer to the open row. */
function boxFor(panel: BriefPanelState) {
  const { selected, look } = panel;
  if (look.picture) {
    const placeholder = 'Ask about this picture, such as “why is this failing?”';
    const { draft, setDraft, submit, canSend } = look;
    return { label: 'Your question', placeholder, draft, setDraft, submit, canSend };
  }
  const canAnswer = selected !== null && selected.kind !== 'review';
  const placeholder =
    panel.waiting.length > 1
      ? 'Answer one chat or several, or ask what’s running'
      : canAnswer
        ? 'Answer in your own words'
        : selected
          ? 'Open this one in Frink to answer it'
          : 'Nothing to answer';
  const { draft, setDraft, submit } = panel;
  const label = canAnswer ? `Your answer to: ${selected.title}` : placeholder;
  const canSend = Boolean(draft.trim() || (canAnswer && selected.options.length));
  return { label, placeholder, draft, setDraft, submit, canSend };
}

function AnswerBox({ panel, inputRef }: AnswerBoxProps): ReactElement {
  const { look } = panel;
  const box = boxFor(panel);
  return (
    <div className="border-t border-border/60">
      <LookProblem look={look} />
      {!look.picture && <BoxReply panel={panel} />}
      <div className="flex items-center gap-2 py-3 pr-3 pl-5">
        <input
          ref={inputRef}
          autoFocus
          autoComplete="off"
          aria-label={box.label}
          placeholder={box.placeholder}
          value={box.draft}
          onChange={(event) => box.setDraft(event.target.value)}
          className="h-7 min-w-0 flex-1 bg-transparent text-sm outline-hidden placeholder:text-muted-foreground"
        />
        {!look.picture && (
          <Button variant="ghost" className="px-2 text-muted-foreground" onClick={look.capture}>
            Show it my screen
          </Button>
        )}
        {!look.picture && (
          <Button
            variant="ghost"
            className="px-2 text-muted-foreground"
            onClick={() => window.desktopApi.brief.show('talk')}
          >
            Talk
          </Button>
        )}
        <Button
          variant="ghost"
          iconOnly
          aria-label="Send"
          disabled={!box.canSend}
          onClick={box.submit}
        >
          <CornerDownLeft className="size-4" />
        </Button>
      </div>
      <KeyHints forPicture={look.picture !== null} />
    </div>
  );
}

function KeyHints({ forPicture }: { forPicture: boolean }): ReactElement {
  const hints = [
    ['↵', 'send'],
    ['Esc', 'close'],
  ];
  if (!forPicture) {
    hints.unshift(['↑ ↓', 'move'], ['← →', 'choose']);
    hints.splice(3, 0, [isMacOS() ? '⌘↵' : 'Ctrl+↵', 'open chat']);
  }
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
        {!panel.look.picture && selected?.title}
        {!panel.look.picture && suggested && ` Suggested answer: ${suggested}`}
      </p>
    </>
  );
}
