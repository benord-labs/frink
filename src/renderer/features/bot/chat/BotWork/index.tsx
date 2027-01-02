import { useState, type ReactElement } from 'react';
import {
  askWords,
  isLongAsk,
  READING_REPLY,
  SEND_IT,
  skippedWords,
} from '../../../../../shared/lib/bot/queue';
import { repliesAt } from '../../../../../shared/lib/bot/replies';
import type { BotDecision, BotItem } from '../../../../../shared/types/bot';
import { cn } from '@/lib/utils';
import { BotAppLine } from '../BotAppLine';
import { BotBubble } from '../BotBubble';
import { BotChip } from '../BotChip';
import { BotLiveLine } from '../BotLiveLine';
import { BotPageAsk } from '../BotPageAsk';
import { BotPermission } from '../BotPermission';
import { BotPhotos } from '../BotPhotos';
import { BotPreview } from '../BotPreview';
import { BotResultCard } from '../BotResultCard';
import { BOT_ARRIVE_CLASS } from '../constants';

type BotWorkActions = {
  onDecide: (decision: BotDecision) => void;
  /** They said yes to sending these words, as they stood there. */
  onSend: (yes: { id: string; words: string }) => void;
  /** The person dealt with what the job waits for on its page. */
  onDone: (id: string) => void;
  onStop: (id: string) => void;
  onRetry: (id: string) => void;
  /** Shows the page the job is on, to sign in or look. */
  onOpenPage: (item: BotItem) => void;
  /** `index` is the photo's place among those of news. */
  onOpenPicture: (item: BotItem, index?: number) => void;
  /** Shows `item.proofLink`. */
  onOpenProof: (item: BotItem) => void;
};

type StateProps = BotWorkActions & {
  item: BotItem;
  /** Its last answer is on its way. */
  isBusy?: boolean;
  /** Another question is asked first: a message can only answer one. */
  isLater?: boolean;
  folded?: boolean;
};

type Props = StateProps & {
  /** It came in just now, so it moves in. */
  isNew?: boolean;
};

function AskText({ item, folded }: Pick<StateProps, 'item' | 'folded'>): ReactElement {
  const [open, setOpen] = useState(false);
  const words = askWords(item);
  const canFold = folded && isLongAsk(words);
  return (
    <>
      <BotBubble>
        <span className={canFold && !open ? 'line-clamp-3' : undefined}>{words}</span>
      </BotBubble>
      {canFold && (
        <BotChip onClick={() => setOpen(!open)}>{open ? 'Show less' : 'Show more'}</BotChip>
      )}
      {item.isReading && (
        <p role="status" className="text-xs text-muted-foreground">
          {READING_REPLY}
        </p>
      )}
    </>
  );
}

/** An app that wants a yes. */
function Permission({ item, isBusy, folded, onDecide, onOpenPicture }: StateProps): ReactElement {
  const { id, preview, always, picture } = item;
  return (
    <>
      <AskText key={item.id} item={item} folded={folded} />
      <BotPreview text={preview} picture={picture} onOpenPicture={() => onOpenPicture(item)} />
      <BotPermission
        always={always}
        isBusy={isBusy}
        onYes={() => onDecide({ id, say: 'yes' })}
        onAlways={(shown) => onDecide({ id, say: 'always', shown })}
        onNo={() => onDecide({ id, say: 'no' })}
      />
    </>
  );
}

/** A job that can't go on alone. A question is answered in the message box, as any other. */
function NeedsYou(props: StateProps): ReactElement {
  const { item, isBusy, folded, onDecide, onSend, onDone, onOpenPage, onOpenPicture } = props;
  const { id, ask, preview, always } = item;
  const onNo = (): void => onDecide({ id, say: 'no' });
  return (
    <>
      <AskText key={item.id} item={item} folded={folded} />
      <BotPreview text={preview} picture={null} onOpenPicture={() => onOpenPicture(item)} />
      {ask === 'question' && preview ? (
        <BotPermission
          yes={SEND_IT}
          always={always}
          isBusy={isBusy}
          onYes={() => onSend({ id, words: preview })}
          onAlways={(shown) => onDecide({ id, say: 'always', shown, words: preview })}
          onNo={onNo}
        />
      ) : ask === null || ask === 'permission' || ask === 'question' ? (
        <div className="flex flex-wrap gap-2 py-1.5">
          <BotChip disabled={isBusy} onClick={onNo}>
            Not now
          </BotChip>
        </div>
      ) : (
        <BotPageAsk
          kind={ask}
          isBusy={isBusy}
          onOpen={() => onOpenPage(item)}
          onDone={() => onDone(id)}
          onNo={onNo}
        />
      )}
    </>
  );
}

/** One sentence, and a card only when there is something to see. */
function Done({ item, onOpenPicture, onOpenProof }: StateProps): ReactElement {
  const { title, summary, proofLink, picture } = item;
  return (
    <>
      <BotBubble>{summary ?? `Done: ${title}.`}</BotBubble>
      {(proofLink ?? picture) && (
        <BotResultCard
          title={title}
          picture={picture}
          onOpenPicture={() => onOpenPicture(item)}
          link={proofLink ? { label: 'See it', onOpen: () => onOpenProof(item) } : null}
        />
      )}
    </>
  );
}

/** A task that starts on an app's news has a run for each, so its title alone does not say which. */
const forNews = ({ app, says }: BotItem): string => (!app && says ? ` for: ${says}` : '');

function Failed({ item, isBusy, onRetry }: StateProps): ReactElement {
  const { id, title, summary } = item;
  return (
    <>
      <BotBubble>
        {`I couldn’t finish “${title}”${forNews(item)}. ${summary ?? ''}`.trim()}
      </BotBubble>
      <div className="py-1.5">
        <BotChip disabled={isBusy} onClick={() => onRetry(id)}>
          Try again
        </BotChip>
      </div>
    </>
  );
}

/** An ask behind the one on the message box, with nothing to press yet. It asks nothing, as the owner
 * would answer it first. All it would do stands here too: "yes, both" is a yes to it. */
const Later = ({ item, onOpenPicture }: StateProps): ReactElement => (
  <>
    <BotBubble>
      <span className="line-clamp-3">{`Next: ${item.state === 'waiting' ? item.title : askWords(item)}`}</span>
    </BotBubble>
    <BotPreview text={item.preview} picture={null} onOpenPicture={() => onOpenPicture(item)} />
  </>
);

/** A question the owner put aside keeps the words it was about: they may still write about it. */
function Cancelled({ item, onOpenPicture }: StateProps): ReactElement {
  const { said, title, question, preview } = item;
  return (
    <>
      <BotBubble>
        {said === 'no' ? skippedWords(item) : `Stopped: ${title}${forNews(item)}.`}
      </BotBubble>
      <BotPreview
        text={question && preview}
        picture={null}
        onOpenPicture={() => onOpenPicture(item)}
      />
    </>
  );
}

function ItemState(props: StateProps): ReactElement {
  const { item, onStop } = props;
  switch (item.state) {
    case 'waiting':
      return <Permission {...props} />;
    case 'needs_you':
      return <NeedsYou {...props} />;
    case 'queued':
      return (
        <BotLiveLine
          doing={item.beginsAt ? repliesAt(item.beginsAt) : 'Up next'}
          picture={null}
          onStop={() => onStop(item.id)}
        />
      );
    case 'running':
      return (
        <BotLiveLine
          doing={item.live?.doing ?? 'Getting started'}
          picture={item.live?.picture ?? null}
          onStop={() => onStop(item.id)}
        />
      );
    case 'done':
      return <Done {...props} />;
    case 'failed':
      return <Failed {...props} />;
    case 'cancelled':
      return <Cancelled {...props} />;
  }
}

/** What an app tells, in its own words and under its own name, then what the bot knows of it. */
function News({ item, onOpenPicture }: Pick<StateProps, 'item' | 'onOpenPicture'>): ReactElement {
  const { app, summary, title, found, photos = [] } = item;
  return (
    <>
      {app && <BotAppLine app={app}>says</BotAppLine>}
      <BotBubble isQuote>{summary ?? title}</BotBubble>
      <BotPhotos photos={photos} onOpen={(index) => onOpenPicture(item, index)} />
      {found && <BotBubble>{found}</BotBubble>}
    </>
  );
}

/** One piece of background work in the chat, as it stands: asked, working, stuck, done or failed. Or
 * an app's news. */
export function BotWork({ isNew = false, ...props }: Props): ReactElement {
  const { app, title, says, said, state, isNews } = props.item;
  const className = cn('flex w-full flex-col items-start gap-1.5', isNew && BOT_ARRIVE_CLASS);
  if (isNews) {
    return (
      <div className={className}>
        <News item={props.item} onOpenPicture={props.onOpenPicture} />
      </div>
    );
  }
  const isUnderWay = state === 'queued' || state === 'running';
  const news = isUnderWay ? `asked: ${title}` : 'asked for this';
  return (
    <div key={state} className={className}>
      {app && (
        <BotAppLine app={app}>
          {says ? `says ${says}` : state === 'waiting' ? 'has a job for me' : news}
        </BotAppLine>
      )}
      {said === 'always' && <BotBubble>Will do, every time.</BotBubble>}
      {props.isLater ? <Later {...props} /> : <ItemState {...props} />}
    </div>
  );
}
