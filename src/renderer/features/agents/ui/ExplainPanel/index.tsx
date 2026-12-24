import { Button } from '@benord-labs/frink-primitives';
import { X } from 'lucide-react';
import { type ReactElement, useEffect, useRef, useState } from 'react';
import { MemoizedMarkdown } from '../../../../components/chat-markdown-renderer';
import { Popover, PopoverAnchor, PopoverContent } from '../../../../components/ui/popover';
import { useSettingsNavigation } from '../../../../hooks/useSettingsNavigation';
import { currentRange, rememberCaret } from '../../../../lib/agent-chat/composer-input/caret';
import { type ExplainAnchor, PANEL_GAP } from '../../../../lib/agent-chat/explain/anchor';
import {
  askFollowUp,
  closeExplanation,
  type Explanation,
  type ExplainTurn,
  prepareExplanation,
  tryAgain,
} from '../../../../lib/agent-chat/explain/state';
import { stopReading, useReading } from '../../../../lib/voice/read-aloud';
import { cn } from '../../../../lib/utils';
import type { TextSelectionSource } from '../../context/text-selection-context';
import { ReadAloudButton } from '../ReadAloudPlayer/ReadAloudButton';

const TEXT_BUTTON =
  'h-6 shrink-0 rounded-md px-2 text-xs font-normal text-muted-foreground hover:text-foreground';
const FIX_BUTTON = 'h-7 border border-border text-xs text-foreground';
const CUT_NOTES = {
  selection: 'Explained the first part of a long selection.',
  reply: 'Explained the first part of a long reply.',
};
const PROBLEMS = {
  failed: 'Claude could not finish. This login may be at its limit, or you may be offline.',
  'no-login': 'Explaining needs a Claude login. You can add one in Settings, or ask in this chat.',
};
type ProblemStatus = keyof typeof PROBLEMS;
const isProblem = (status: ExplainTurn['status']): status is ProblemStatus => status in PROBLEMS;
const isAnswering = (status: ExplainTurn['status']) => status === 'waiting' || status === 'writing';

function Turn({
  turn: { id, asked, answer, status },
  onAskInChat,
}: {
  turn: ExplainTurn;
  onAskInChat: () => void;
}): ReactElement {
  return (
    <div className="flex flex-col gap-1.5">
      {asked && <p className="text-sm font-medium text-foreground">{asked}</p>}
      {answer && <MemoizedMarkdown content={answer} id={`explain-${id}`} />}
      {status === 'waiting' && (
        <p className="animate-pulse text-sm text-muted-foreground motion-reduce:animate-none">
          Explaining
        </p>
      )}
      {isProblem(status) && <Problem status={status} onAskInChat={onAskInChat} />}
    </div>
  );
}

/** What went wrong, and what the person can do about it. */
function Problem({
  status,
  onAskInChat,
}: {
  status: ProblemStatus;
  onAskInChat: () => void;
}): ReactElement {
  const { openSettingsTab } = useSettingsNavigation();
  return (
    <div className="flex flex-col items-start gap-2">
      <p role="alert" className="text-sm text-muted-foreground">
        {PROBLEMS[status]}
      </p>
      <div className="flex gap-1.5">
        {status === 'failed' ? (
          <Button variant="ghost" size="sm" onClick={tryAgain} className={FIX_BUTTON}>
            Try again
          </Button>
        ) : (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => openSettingsTab('models')}
            className={FIX_BUTTON}
          >
            Open Settings
          </Button>
        )}
        <Button variant="ghost" size="sm" onClick={onAskInChat} className="h-7 text-xs">
          Ask in chat
        </Button>
      </div>
    </div>
  );
}

function FollowUp({ chatId, busy }: { chatId: string; busy: boolean }): ReactElement {
  const [question, setQuestion] = useState('');
  return (
    <form
      className="border-t border-border/60 px-3 py-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (busy || !question.trim()) return;
        askFollowUp(question.trim());
        setQuestion('');
      }}
    >
      <input
        value={question}
        onChange={(e) => {
          setQuestion(e.target.value);
          prepareExplanation(chatId);
        }}
        placeholder="Ask a follow-up"
        aria-label="Ask a follow-up"
        className="w-full bg-transparent text-sm text-foreground outline-hidden placeholder:text-muted-foreground"
      />
    </form>
  );
}

/** What the person can do with a finished answer, and the login it came from. */
function AnswerActions({
  explanation: { id, subChatId, selection },
  answer: { asked, answer, login },
  onUse,
}: {
  explanation: Explanation;
  answer: ExplainTurn;
  onUse: (text: string) => void;
}): ReactElement {
  const readingId = `explain:${id}`;
  const isReading = useRef(false);
  isReading.current = useReading(readingId) !== null;
  // Closing the panel stops the voice; so does a new question, which takes this row away.
  useEffect(
    () => () => {
      if (isReading.current) stopReading();
    },
    [],
  );
  const quoted = selection ? `'${selection.slice(0, 80)}'` : 'the reply';
  const forChat = asked
    ? `Side question about ${quoted}: ${asked}\n\nAnswer: ${answer}`
    : `Explanation of ${quoted} from a side question: ${answer}`;
  return (
    <>
      <ReadAloudButton messageId={readingId} subChatId={subChatId} text={answer} />
      <Button variant="ghost" size="sm" onClick={() => onUse(forChat)} className={TEXT_BUTTON}>
        Use in chat
      </Button>
      <p className="ml-auto min-w-0 truncate pr-1.5 text-xs text-muted-foreground">
        {login ? `Claude, ${login} login` : 'Claude'}
      </p>
    </>
  );
}

/** Every answer in the panel, oldest first. */
function Conversation({
  explanation: { turns, context },
  onAskInChat,
}: {
  explanation: Explanation;
  onAskInChat: () => void;
}): ReactElement {
  const bodyRef = useRef<HTMLDivElement>(null);
  /** The question whose answer the person has scrolled for themselves. */
  const scrolledFor = useRef<string | null>(null);
  // Keeps the newest question at the top while its answer arrives under it.
  useEffect(() => {
    if (scrolledFor.current === turns.at(-1)?.id) return;
    const body = bodyRef.current;
    const newest = body?.children[turns.length - 1];
    if (body && turns.length > 1 && newest instanceof HTMLElement)
      body.scrollTop = newest.offsetTop - body.offsetTop;
  }, [turns]);
  return (
    <div
      ref={bodyRef}
      onWheel={() => {
        scrolledFor.current = turns.at(-1)?.id ?? null;
      }}
      className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 pb-3 [scrollbar-color:hsl(var(--muted-foreground)/0.3)_transparent] [scrollbar-width:thin]"
    >
      {turns.map((turn) => (
        <Turn key={turn.id} turn={turn} onAskInChat={onAskInChat} />
      ))}
      {context.cut && turns.at(-1)?.status === 'answered' && (
        <p className="text-xs text-muted-foreground">{CUT_NOTES[context.cut]}</p>
      )}
    </div>
  );
}

/** What a screen reader hears: that an answer is coming, then all of it once. */
const spokenStatus = ({ status, answer }: ExplainTurn): string | null => {
  if (isAnswering(status)) return 'Explaining';
  return status === 'answered' ? answer : null;
};

/** Which side of the words the panel sits on, as the chat grows and shrinks. */
function usePanelSide(anchor: ExplainAnchor): ReturnType<ExplainAnchor['side']> {
  const [side, setSide] = useState(anchor.side);
  useEffect(() => {
    const observer = new ResizeObserver(() => setSide(anchor.side()));
    observer.observe(anchor.pane);
    return () => observer.disconnect();
  }, [anchor]);
  return side;
}

/** Inside the chat, and clear of the composer that floats over its end. */
const panelBounds = ({ pane, dockHeight }: ExplainAnchor) => ({
  collisionBoundary: pane,
  collisionPadding: {
    top: PANEL_GAP,
    right: PANEL_GAP,
    bottom: PANEL_GAP + dockHeight(),
    left: PANEL_GAP,
  },
});

/** One pixel under the room there is, or rounding would send a full panel to the other side. */
const MAX_HEIGHT =
  'max-h-[min(20rem,max(calc(var(--radix-popover-content-available-height)-1px),10rem))]';
/** Above the words, the panel opens at its full height: growing would move its text up. */
const MIN_HEIGHTS = {
  top: 'min-h-[min(20rem,max(calc(var(--radix-popover-content-available-height)-1px),10rem))]',
  bottom: 'min-h-40',
  right: 'min-h-40',
};

const isEditor = (target: EventTarget | null): target is HTMLElement =>
  target instanceof HTMLElement && target.isContentEditable;

/** Puts the caret back where the person last typed. The follow-up box takes the page's only one,
 * and focus alone would return it to the start of their message. */
function useCaretReturn(): () => void {
  const putBack = useRef(rememberCaret());
  useEffect(() => {
    const remember = (e: Event) => {
      if (!isEditor(e.target)) return;
      // Dictation also writes in the message while the caret is in the follow-up box.
      if (e.type === 'input' && !e.target.contains(currentRange()?.startContainer ?? null)) return;
      putBack.current = rememberCaret();
    };
    document.addEventListener('focusout', remember);
    // Dictation writes in the message while the panel is open, and moves the caret as it does.
    document.addEventListener('input', remember);
    return () => {
      document.removeEventListener('focusout', remember);
      document.removeEventListener('input', remember);
    };
  }, []);
  return () => {
    if (isEditor(document.activeElement)) putBack.current(document.activeElement);
  };
}

type PanelProps = {
  explanation: Explanation;
  addTextContext: (text: string, source: TextSelectionSource) => void;
  onFocusComposer: () => void;
};

function OpenPanel({ explanation, addTextContext, onFocusComposer }: PanelProps): ReactElement {
  const { chatId, messageId, selection, context, anchor, turns } = explanation;
  const contentRef = useRef<HTMLDivElement>(null);
  const cameFrom = useRef(document.activeElement);
  const returnCaret = useCaretReturn();
  const side = usePanelSide(anchor);
  const last = turns[turns.length - 1];
  const isBusy = isAnswering(last.status);
  const minHeight = isProblem(last.status) ? '' : MIN_HEIGHTS[side];
  const giveToChat = (text: string) => {
    addTextContext(text, { type: 'assistant-message', messageId });
    closeExplanation();
    onFocusComposer();
    returnCaret();
  };
  const askInChat = () => {
    const words = selection ?? context.reply;
    giveToChat(last.asked ? `My question: ${last.asked}\n\nAbout: ${words}` : words);
  };
  // Try again goes away when it is pressed, and would take the keyboard with it.
  useEffect(() => {
    if (document.activeElement === document.body) contentRef.current?.focus();
  }, [last.id]);
  return (
    <Popover open onOpenChange={closeExplanation}>
      <PopoverAnchor virtualRef={{ current: anchor }} />
      <PopoverContent
        ref={contentRef}
        role="region"
        aria-label="Explanation"
        side={side}
        align="start"
        sideOffset={PANEL_GAP}
        {...panelBounds(anchor)}
        hideWhenDetached
        updatePositionStrategy="always"
        onInteractOutside={(e) => e.preventDefault()}
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          contentRef.current?.focus();
        }}
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          if (document.activeElement !== document.body) return;
          if (!(cameFrom.current instanceof HTMLElement)) return;
          cameFrom.current.focus();
          returnCaret();
        }}
        // React sends focus to the chat this is rendered in, which would start its agent.
        onFocus={(e) => e.stopPropagation()}
        className={cn(
          minHeight,
          MAX_HEIGHT,
          'flex w-[min(360px,var(--radix-popover-content-available-width))] flex-col overflow-hidden py-0 outline-hidden',
        )}
      >
        <div className="flex items-center gap-2 py-1.5 pl-3 pr-1.5">
          <p className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
            {selection ? `“${selection}”` : 'This reply'}
          </p>
          <Button
            variant="ghost"
            size="icon"
            onClick={closeExplanation}
            aria-label="Close explanation"
            className="h-6 w-6 shrink-0 rounded-md text-muted-foreground hover:text-foreground"
          >
            <X className="h-3.5 w-3.5" />
          </Button>
        </div>
        <Conversation explanation={explanation} onAskInChat={askInChat} />
        <p role="status" className="sr-only">
          {spokenStatus(last)}
        </p>
        {last.status !== 'no-login' && <FollowUp chatId={chatId} busy={isBusy} />}
        {!isProblem(last.status) && (
          <div className="flex h-8 items-center gap-1 px-1.5 pb-1.5">
            {isBusy ? (
              <p className="px-1.5 text-xs text-muted-foreground">Esc to close</p>
            ) : (
              <AnswerActions explanation={explanation} answer={last} onUse={giveToChat} />
            )}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** A side answer about a reply, held beside its words. Nothing in it reaches the chat on its own. */
export function ExplainPanel({
  explanation,
  ...chat
}: Omit<PanelProps, 'explanation'> & { explanation: Explanation | null }): ReactElement | null {
  return explanation && <OpenPanel key={explanation.id} explanation={explanation} {...chat} />;
}
