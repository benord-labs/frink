import { Textarea } from '@benord-labs/frink-primitives';
import { formatDistanceToNowStrict } from 'date-fns';
import { type KeyboardEvent, type ReactElement, useState } from 'react';
import { foldQuestion } from '../../../../../shared/lib/brief/long-question';
import { lostWords } from '../../../../../shared/lib/brief/rows';
import type { BriefAnswer, BriefRow } from '../../../../../shared/types/brief';
import { BotChip } from '../BotChip';
import { BOT_LINK_CLASS } from '../constants';

/** A question longer than this shows its first lines and the sentence that asks. */
const LONG_CHARS = 240;
const QUESTION_CLASS = 'text-[14.5px] leading-[22px] text-foreground';

type Props = {
  row: BriefRow;
  /** What was sent, or why it was not. */
  answer: BriefAnswer | undefined;
  draft: string;
  onDraft: (words: string) => void;
  onAnswer: (words: string) => void;
  onUndo: (answer: BriefAnswer) => void;
  onOpen: () => void;
};

function Sent({ answer, onUndo }: { answer: BriefAnswer } & Pick<Props, 'onUndo'>): ReactElement {
  const isHeld = answer.state === 'held';
  return (
    <p role="status" className="mt-1.5 flex items-baseline gap-3 text-sm text-muted-foreground">
      <span className="min-w-0 wrap-anywhere">
        {isHeld ? 'Sending' : 'Sent'}: {answer.text}
      </span>
      {isHeld && answer.id && (
        <button type="button" className={BOT_LINK_CLASS} onClick={() => onUndo(answer)}>
          Undo
        </button>
      )}
    </p>
  );
}

function OwnWords({
  row,
  draft,
  onDraft,
  onAnswer,
}: Pick<Props, 'row' | 'draft' | 'onDraft' | 'onAnswer'>): ReactElement {
  const words = draft.trim();
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (words) onAnswer(words);
  };
  return (
    <div className="mt-2 flex items-end gap-2">
      <Textarea
        rows={1}
        value={draft}
        aria-label={`Your answer to: ${row.title}`}
        placeholder="Answer in your own words"
        onChange={(event) => onDraft(event.target.value)}
        onKeyDown={onKeyDown}
        className="field-sizing-content max-h-40 min-h-9 flex-1 resize-none rounded-[18px] px-4 py-[7px] text-sm leading-5"
      />
      {words && (
        <BotChip isFirst onClick={() => onAnswer(words)}>
          Send
        </BotChip>
      )}
    </div>
  );
}

function Answers(props: Props): ReactElement {
  const { row, draft, onAnswer, onOpen } = props;
  const [isWriting, setIsWriting] = useState(false);
  if (row.kind === 'review') {
    return (
      <div className="mt-2">
        <BotChip onClick={onOpen}>Open chat</BotChip>
      </div>
    );
  }
  const hasBox = isWriting || draft !== '' || row.options.length === 0;
  return (
    <>
      {row.options.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-x-3 gap-y-2">
          {row.options.map((option) => (
            <BotChip
              key={option}
              className="h-auto min-h-9 max-w-full py-1.5 text-left whitespace-normal"
              onClick={() => onAnswer(option)}
            >
              {option}
            </BotChip>
          ))}
          {!hasBox && (
            <BotChip
              className="px-0 text-muted-foreground inset-ring-0 hover:bg-transparent hover:text-foreground"
              onClick={() => setIsWriting(true)}
            >
              Something else
            </BotChip>
          )}
        </div>
      )}
      {hasBox && <OwnWords {...props} />}
    </>
  );
}

/** A long question is cut in its middle: what it asks comes last, and has to be read before a press. */
function Question({ children }: { children: string }): ReactElement {
  const [isWhole, setIsWhole] = useState(false);
  const folded = isWhole ? null : foldQuestion(children, LONG_CHARS);
  if (!folded) return <p className={QUESTION_CLASS}>{children}</p>;
  return (
    <div className={QUESTION_CLASS}>
      <p className="line-clamp-2">{folded.start}</p>
      <button
        type="button"
        className="cursor-pointer text-sm text-muted-foreground hover:text-foreground"
        onClick={() => setIsWhole(true)}
      >
        Show more
      </button>
      <p>{folded.end}</p>
    </div>
  );
}

/** What stands beside the question and often says what it is about, or what a yes costs. */
function Around({ children }: { children: string | undefined }): ReactElement | null {
  if (!children) return null;
  return <p className="text-sm leading-5 text-muted-foreground">{children}</p>;
}

/** What another chat waits for, in that chat's own words, answered here. */
export function BotWaitingChat(props: Props): ReactElement {
  const { row, answer, draft, onUndo, onOpen } = props;
  const isAnswered = answer && answer.state !== 'refused';
  const lost = lostWords(answer, draft, row);
  return (
    <li className="px-[15px] py-3 wrap-anywhere">
      <p className="flex items-baseline gap-3 text-xs leading-5 text-muted-foreground">
        <button
          type="button"
          onClick={onOpen}
          aria-label={`Open ${row.chat}`}
          className="min-w-0 cursor-pointer truncate rounded-sm text-left outline-hidden hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring"
        >
          {row.chat}
        </button>
        <span className="ml-auto shrink-0">{formatDistanceToNowStrict(row.since)}</span>
      </p>
      <Around>{row.before}</Around>
      <Question key={row.title}>{row.title}</Question>
      <Around>{row.after}</Around>
      {row.why && <p className="text-sm leading-5 text-muted-foreground">{row.why}</p>}
      <Around>{row.asked && `It asked: ${row.asked}`}</Around>
      {answer?.state === 'refused' && (
        <p role="status" className="mt-1.5 text-sm">
          Not sent. {answer.reason}
          {lost && ` You wrote: ${lost}`}
        </p>
      )}
      {isAnswered ? <Sent answer={answer} onUndo={onUndo} /> : <Answers {...props} />}
    </li>
  );
}
