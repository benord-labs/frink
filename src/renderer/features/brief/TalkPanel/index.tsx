import { Button } from '@benord-labs/frink-primitives';
import {
  type KeyboardEvent,
  type ReactElement,
  useEffect,
  useId,
  useRef,
  useSyncExternalStore,
} from 'react';
import { Kbd } from '@/components/ui/kbd';
import { type Talk, useTalk } from '@/lib/brief/talk/use-talk';
import type { VoiceLineMode } from '@/lib/brief/talk/voice-line';
import { useBriefHeight } from '@/lib/brief/use-brief-window';
import { keysToAriaLabel, keysToDisplayPlatform } from '@/lib/hotkeys';
import { acceleratorKeys } from '@/lib/hotkeys/accelerator';
import { overlayGlass } from '@/lib/overlay-styles';
import { cn } from '@/lib/utils';
import { isMacOS } from '@/lib/utils/platform';
import {
  isTalkReady,
  type TalkAsk,
  type TalkCaption,
  type TalkProblem,
  type TalkState,
} from '../../../../shared/types/talk';
import { MainButton } from './MainButton';
import { TalkLines } from './TalkLines';
import { TalkSetup } from './TalkSetup';
import { VoiceLine } from './VoiceLine';

const HEADING = 'text-xl leading-snug font-semibold tracking-tight';

/** Undoes the newest message that has not left yet. True when there was one. */
function undoLast(talk: Talk): boolean {
  const held = talk.state?.lines.findLast(({ state }) => state === 'held');
  if (held) talk.undo(held.id);
  return held !== undefined;
}

function onTalkKey(event: KeyboardEvent, talk: Talk): void {
  const isUndo = event.key === 'z' && (event.metaKey || event.ctrlKey);
  const isOnButton = event.target instanceof HTMLButtonElement;
  if (event.key === 'Escape') window.desktopApi.brief.hide();
  else if (event.key === ' ' && !isOnButton) talk.interrupt();
  else if (!isUndo || !undoLast(talk)) return;
  event.preventDefault();
}

/** A spoken conversation about the person's chats, in the same small window as the brief. */
export function TalkPanel(): ReactElement {
  const talk = useTalk();
  const root = useRef<HTMLElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  useBriefHeight(root, scroller);
  const hasProblem = talk.problem !== null;
  const open = talk.state?.phase === 'ended' ? null : talk.state;

  // Focused and without a button in reach, the keys still have to land here.
  useEffect(() => {
    if (document.activeElement === document.body) root.current?.focus();
  });
  // A problem waits for the person, who may first have to look elsewhere.
  useEffect(() => {
    if (!hasProblem) return;
    window.desktopApi.brief.setPending(true);
    return () => window.desktopApi.brief.setPending(false);
  }, [hasProblem]);

  return (
    // The window grows upwards, so what is at the bottom must not move with it.
    <div className="flex h-screen flex-col justify-end">
      <main
        ref={root}
        tabIndex={-1}
        aria-label="Talk to Frink"
        onKeyDown={(event) => onTalkKey(event, talk)}
        className={cn(
          'flex max-h-screen flex-col overflow-hidden rounded-2xl border text-sm text-foreground outline-hidden',
          overlayGlass,
          // Nothing can blur the other apps behind this window, so its glass is always solid.
          '[--glass-opacity:100%]',
        )}
      >
        <div ref={scroller} className="min-h-0 overflow-y-auto">
          <div>
            {/* A message still goes after a problem ended the conversation, so Undo stays with it. */}
            <TalkLines lines={talk.state?.lines ?? []} onUndo={talk.undo} onOpen={talk.open} />
            <Body state={open} talk={talk} />
          </div>
        </div>
        {open && (
          <button
            type="button"
            aria-label="Stop Frink talking"
            onClick={talk.interrupt}
            className="px-5 outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          >
            <VoiceLine mode={modeOf(open)} audio={talk.audio} />
          </button>
        )}
        <Footer state={open} shortcut={talk.shortcut} />
      </main>
    </div>
  );
}

/** What went wrong, what Talk still needs, or the words themselves. */
function Body({ state, talk }: { state: TalkState | null; talk: Talk }): ReactElement {
  const { setup, problem } = talk;
  if (problem) return <Problem problem={problem} talk={talk} />;
  if (setup && !state && (talk.wasHeldUp || !isTalkReady(setup))) {
    return <TalkSetup talk={talk} setup={setup} />;
  }
  return <Words state={state} isKnown={setup !== null} talk={talk} />;
}

function modeOf({ phase }: TalkState): VoiceLineMode {
  if (phase === 'thinking') return 'thinking';
  if (phase === 'speaking') return 'frink';
  return phase === 'listening' || phase === 'paused' ? 'you' : 'still';
}

/** `isKnown`: what Talk needs has been looked up. */
type WordsProps = { state: TalkState | null; isKnown: boolean; talk: Talk };

/** The one place words appear: the open question, or whoever spoke last. */
function Words({ state, isKnown, talk }: WordsProps): ReactElement {
  if (state?.ask) return <Ask ask={state.ask} caption={state.caption} talk={talk} />;
  return (
    // Tall enough for two lines, so most words come and go without moving the panel.
    <div className="flex min-h-20 flex-col justify-center px-5 pt-3">
      {state?.caption ? (
        <Caption caption={state.caption} />
      ) : state?.phase === 'listening' ? (
        <h1 className={HEADING}>
          Go ahead. <span className="text-muted-foreground">Try “what needs me?”</span>
        </h1>
      ) : (
        // Nothing said before the microphone is open would be heard.
        <h1 className={HEADING}>{isKnown && 'One moment.'}</h1>
      )}
    </div>
  );
}

function Caption({ caption: { who, text } }: { caption: TalkCaption }): ReactElement {
  if (who === 'you')
    return (
      // A long thought keeps its newest words in view: three whole lines, filled from the bottom.
      <div className={cn(HEADING, 'flex max-h-[3lh] flex-col justify-end overflow-hidden')}>
        <p className="text-muted-foreground">
          <span className="sr-only">You: </span>
          {text}
        </p>
      </div>
    );
  return (
    // Each sentence fades in, and is shown whole however long it is.
    <p
      key={text}
      className={cn(
        HEADING,
        'text-balance motion-safe:animate-in motion-safe:fade-in motion-safe:duration-200',
      )}
    >
      <span className="sr-only">Frink: </span>
      {text}
    </p>
  );
}

const ASKS: Record<TalkAsk['kind'], { yes: string; no: string }> = {
  send: { yes: 'Send', no: 'Don’t send' },
  start: { yes: 'Start', no: 'Don’t start' },
  stop: { yes: 'Stop it', no: 'Leave it' },
};
const askTitle = ({ kind, chat }: TalkAsk) =>
  ({ send: `To ${chat}`, start: chat, stop: chat })[kind];

type AskProps = { ask: TalkAsk; caption: TalkCaption | null; talk: Talk };

/** The exact words that go out once the person says yes. */
function Ask({ ask, caption, talk }: AskProps): ReactElement {
  const question = useRef<HTMLDivElement>(null);
  const wordsId = useId();
  const { id } = ask;
  // The question, not its button: Space still quiets Frink, and can never be taken for a yes.
  useEffect(() => question.current?.focus(), [id]);
  return (
    <div
      ref={question}
      tabIndex={-1}
      role="group"
      aria-labelledby={wordsId}
      className="px-5 pt-4 pb-2 outline-hidden"
    >
      <div id={wordsId}>
        <p className="text-muted-foreground">{askTitle(ask)}</p>
        <p className={cn(HEADING, 'mt-0.5')}>
          {ask.kind === 'stop' ? `${ask.text}?` : `“${ask.text}”`}
        </p>
      </div>
      <div className="mt-3 flex items-center gap-2">
        <MainButton aria-describedby={wordsId} onClick={() => talk.confirm(id, true)}>
          {ASKS[ask.kind].yes}
        </MainButton>
        <Button variant="ghost" aria-describedby={wordsId} onClick={() => talk.confirm(id, false)}>
          {ASKS[ask.kind].no}
        </Button>
        <span className="ml-1 min-w-0 truncate text-muted-foreground">
          {caption?.who === 'you' ? caption.text : 'or say yes or no'}
        </span>
      </div>
    </div>
  );
}

const FIXES: Record<TalkProblem['fix'], string> = {
  retry: 'Try again',
  accounts: 'Open AI accounts',
  microphone: 'Open settings',
  brief: 'Open the brief',
};

function Problem({ problem, talk }: { problem: TalkProblem; talk: Talk }): ReactElement {
  const { text, fix } = problem;
  /** The brief has no Undo for what was said here, so it waits until all of that has gone. */
  const mustStay = fix === 'brief' && talk.state?.lines.some(({ state }) => state === 'held');
  function putRight() {
    if (fix === 'retry') talk.begin();
    else if (fix === 'accounts') talk.open({ view: 'accounts' });
    else if (fix === 'microphone') talk.openMicrophoneSettings();
    else window.desktopApi.brief.show('brief');
  }
  return (
    <div className="px-5 pt-5 pb-2">
      <p role="alert" className={cn(HEADING, 'text-balance')}>
        {text}
      </p>
      <div className="mt-4 flex items-center gap-2">
        <MainButton autoFocus disabled={talk.isStarting || mustStay} onClick={putRight}>
          {FIXES[fix]}
        </MainButton>
        {(fix === 'accounts' || fix === 'microphone') && (
          <Button variant="ghost" disabled={talk.isStarting} onClick={talk.begin}>
            Try again
          </Button>
        )}
      </div>
    </div>
  );
}

function statusOf({ phase, doing }: TalkState): string {
  switch (phase) {
    case 'starting':
      return 'Opening the microphone';
    case 'listening':
      return doing ?? 'Listening';
    case 'thinking':
      return doing ?? 'Thinking';
    case 'speaking':
      return 'Speaking';
    case 'paused':
      return 'Go on';
    case 'ended':
      return '';
  }
}

/** The key that ends Talk from where the person is: Esc reaches the panel only while it is in front. */
function useEndKeys(shortcut: string | null): string[] {
  const isInFront = useSyncExternalStore(onWindowFocus, () => document.hasFocus());
  if (isInFront) return ['Esc'];
  return shortcut ? acceleratorKeys(shortcut) : [];
}

function onWindowFocus(listener: () => void): () => void {
  window.addEventListener('focus', listener);
  window.addEventListener('blur', listener);
  return () => {
    window.removeEventListener('focus', listener);
    window.removeEventListener('blur', listener);
  };
}

type FooterProps = { state: TalkState | null; shortcut: string | null };

function Footer({ state, shortcut }: FooterProps): ReactElement {
  const keys = useEndKeys(shortcut);
  const isMac = isMacOS();
  return (
    <div className="flex min-h-10 items-center gap-3 pr-3 pb-2 pl-5 text-xs text-muted-foreground">
      <p className="min-w-0 flex-1">
        <span role="status">{state && statusOf(state)}</span>
        {state?.notice && <span className="block">{state.notice}</span>}
      </p>
      <Button
        variant="ghost"
        className="h-7 px-2 text-xs text-muted-foreground"
        onClick={() => window.desktopApi.brief.hide()}
      >
        {state ? 'End' : 'Close'}
        {keys.length > 0 && (
          <Kbd className="normal-case" aria-label={keysToAriaLabel(keys, isMac)}>
            {keysToDisplayPlatform(keys, isMac)}
          </Kbd>
        )}
      </Button>
    </div>
  );
}
