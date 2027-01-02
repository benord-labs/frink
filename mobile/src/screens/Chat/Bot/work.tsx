import { type ComponentProps, useState } from 'react';
import { ScrollView, useWindowDimensions, View } from 'react-native';
import { Square } from 'lucide-react-native';
import { asksOf, isLongAsk, READING_REPLY, SEND_IT } from '@frink/shared/lib/bot/queue';
import { repliesAt } from '@frink/shared/lib/bot/replies';
import { sitesText } from '@frink/shared/lib/bot/sites-text';
import type { MobileBotItem } from '@frink/shared/types/remote/mobile-bot';
import type { MobileRequest } from '@frink/shared/types/remote/mobile';
import { useAction } from '../../../lib/connection';
import { useSettled } from '../../../lib/use-settled';
import { Button } from '../../../ui/button';
import { PulseDot } from '../../../ui/glyphs';
import { Text } from '../../../ui/text';
import { radius, space, useTheme } from '../../../ui/theme';
import { Note } from '../note';
import { BotBubble, BotChip } from './bubble';
import { AppLine, AskPreview, JobPicture, NewsPhotos, ResultCard } from './cards';
import { itemWords, pageAsk } from './words';

type Act = (request: MobileRequest) => Promise<boolean>;
type StateProps = { item: MobileBotItem; busy: boolean; act: Act };

function Chips({ children }: { children: React.ReactNode }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, paddingVertical: 2 }}>
      {children}
    </View>
  );
}

function NotNow({ item: { id }, busy, act }: StateProps) {
  return (
    <BotChip disabled={busy} onPress={() => void act({ type: 'botDecide', id, say: 'no' })}>
      Not now
    </BotChip>
  );
}

/** Somebody else's words, never cut short: an outline, so they don't look like the bot's own. */
function Quote({ text }: { text: string }) {
  const t = useTheme();
  return (
    <View
      style={{
        maxWidth: '88%',
        alignSelf: 'flex-start',
        paddingHorizontal: 14,
        paddingVertical: 10,
        borderRadius: 20,
        borderWidth: 1,
        borderColor: t.border,
      }}
    >
      <Text variant="row" selectable style={{ fontWeight: '400' }}>
        {text}
      </Text>
    </View>
  );
}

/** An app that wants a yes. "Always" is a yes to what stands under it, so that goes along with it. */
function Permission(props: StateProps) {
  const { item, busy, act } = props;
  const { id, always } = item;
  const rules = always && `${sitesText(always.sites)}: ${always.why}`;
  return (
    <>
      <Chips>
        <BotChip
          first
          disabled={busy}
          onPress={() => void act({ type: 'botDecide', id, say: 'yes' })}
        >
          Yes
        </BotChip>
        {always && rules && (
          <BotChip
            disabled={busy}
            hint={rules}
            onPress={() =>
              void act({
                type: 'botAlways',
                id,
                shown: { sites: always.sites, why: always.why },
              })
            }
          >
            Yes, always
          </BotChip>
        )}
        <NotNow {...props} />
      </Chips>
      {rules && (
        <Text variant="secondary" color="muted">
          {rules}
        </Text>
      )}
    </>
  );
}

/** The one line a job has while it works. */
function LiveLine({ item: { id, state, doing, beginsAt }, busy, act }: StateProps) {
  const t = useTheme();
  const next = beginsAt ? repliesAt(beginsAt) : 'Up next';
  const words = state === 'queued' ? next : (doing ?? 'Getting started');
  return (
    <LiveWords words={words} still={state === 'queued'}>
      <Button
        small
        variant="plain"
        icon={Square}
        disabled={busy}
        accessibilityLabel={`Stop: ${words}`}
        onPress={() => void act({ type: 'botStop', id })}
        style={{ minHeight: 44, backgroundColor: t.fill }}
      >
        Stop
      </Button>
    </LiveWords>
  );
}

/** What it does right now, in a few words. */
export function LiveWords({
  words,
  still = false,
  children,
}: {
  words: string;
  still?: boolean;
  children?: React.ReactNode;
}) {
  const t = useTheme();
  return (
    <View
      accessibilityLiveRegion="polite"
      style={{
        alignSelf: 'flex-start',
        maxWidth: '100%',
        minHeight: 44,
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        paddingLeft: 16,
        paddingRight: children ? 5 : 16,
        paddingVertical: 5,
        borderRadius: radius.xl + 5,
        backgroundColor: t.fill,
      }}
    >
      {still ? (
        <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: t.muted }} />
      ) : (
        <PulseDot color={t.live} size={7} />
      )}
      <Text variant="row" numberOfLines={2} style={{ flexShrink: 1, fontWeight: '400' }}>
        {words}
      </Text>
      {children}
    </View>
  );
}

/** A job that cannot go on without the person: a page to deal with, or a question. */
function NeedsYou(props: StateProps) {
  const { item, busy, act } = props;
  const { id, ask, preview: shown } = item;
  const page = pageAsk(item);
  return (
    <>
      {page && <BotBubble>{page}</BotBubble>}
      <Chips>
        {ask === 'question' && shown && (
          <BotChip
            first
            disabled={busy}
            onPress={() => void act({ type: 'botAnswer', id, text: SEND_IT, shown })}
          >
            {SEND_IT}
          </BotChip>
        )}
        <NotNow {...props} />
      </Chips>
    </>
  );
}

/** What the person can do about a job as it stands. */
function Answers(props: StateProps) {
  const { item, busy, act } = props;
  const { id, state } = item;
  if (state === 'waiting') return <Permission {...props} />;
  if (state === 'needs_you') return <NeedsYou {...props} />;
  if (state === 'failed')
    return (
      <Chips>
        <BotChip disabled={busy} onPress={() => void act({ type: 'botRetry', id })}>
          Try again
        </BotChip>
      </Chips>
    );
  return null;
}

/** What there is to see of a job that is not under way. */
function Sight({ item, eager }: { item: MobileBotItem; eager: boolean }) {
  const { state, isNews, hasPicture, preview } = item;
  if (state === 'waiting' || (state === 'needs_you' && preview))
    return <AskPreview item={item} eager={eager} />;
  if (state === 'done' && !isNews) return <ResultCard item={item} eager={eager} />;
  if (isNews && hasPicture) return <NewsPhotos item={item} eager={eager} />;
  return hasPicture ? <JobPicture item={item} eager={eager} /> : null;
}

const STACK = { alignItems: 'flex-start', gap: 7 } as const;

/** About three lines, at the usual text size: with less of the words in sight, a yes would be to nothing. */
const LEAST = 72;
/** The line that says there is more. */
const HINT = 18;
/** Text grows to twice its size at most. */
const MAX_FONT_SCALE = 2;
/** How much of the screen what stands above the words to send may take, with the answers in sight. */
const MOST_ABOVE = 0.3;

/** The least a card takes on the message box: room to scroll all of it past, answers and all. */
export function leastAskHeight(fontScale: number, several: boolean) {
  const scale = Math.min(fontScale, MAX_FONT_SCALE);
  return LEAST + STACK.gap + (several ? 2 : 1) * HINT * scale;
}

type Sizes = { above: number; words: number; below: number; whole: number };

/** How tall the words of a card may be, and whether its answers have to scroll along after them. */
function roomFor({ above, words, below, whole }: Sizes, height: number, scale: number) {
  const lines = above + LEAST * scale;
  const least = words > lines ? lines + STACK.gap + HINT * scale : words;
  // Only from what is measured apart from it: going by its own outcome, it would never settle.
  const isCramped = whole > 0 && words > 0 && whole < least + STACK.gap + below - 2;
  const isTight = above > height * MOST_ABOVE || isCramped;
  const most = height * 0.3 + Math.min(above, height * MOST_ABOVE);
  // Never less beside the answers, so that they cannot stand there alone.
  return isTight
    ? { isTight, minHeight: 0, maxHeight: most + below + STACK.gap }
    : { isTight, minHeight: Math.min(words, lines), maxHeight: most };
}

/** A card on the message box: its words scroll, with the answers in sight below them. Where there is
 * no room for the answers and the start of what is sent, the answers scroll along after the words. */
function Within({
  answers,
  sends,
  children,
}: {
  answers: React.ReactNode;
  /** What a yes would send, below what is said about it. */
  sends: React.ReactNode;
  children: React.ReactNode;
}) {
  const { height, fontScale } = useWindowDimensions();
  const [start, setStart] = useState(0);
  const [words, setWords] = useState(0);
  const [length, setLength] = useState(0);
  const [room, setRoom] = useState(0);
  const [top, setTop] = useState(0);
  const [below, setBelow] = useState(0);
  const [whole, setWhole] = useState(0);
  // A pixel or two of rounding is not more to read.
  const hasMore = room > 0 && length - top - room > 2;
  const { isTight, minHeight, maxHeight } = roomFor(
    { above: sends ? start : 0, words, below, whole },
    height,
    Math.min(fontScale, MAX_FONT_SCALE),
  );
  const end = (
    <View style={STACK} onLayout={({ nativeEvent }) => setBelow(nativeEvent.layout.height)}>
      {answers}
    </View>
  );
  return (
    <View
      style={[STACK, { alignSelf: 'stretch', flexShrink: 1 }]}
      onLayout={({ nativeEvent }) => setWhole(nativeEvent.layout.height)}
    >
      <ScrollView
        style={{ alignSelf: 'stretch', flexGrow: 0, minHeight, maxHeight }}
        contentContainerStyle={STACK}
        keyboardShouldPersistTaps="handled"
        scrollEventThrottle={32}
        onContentSizeChange={(_, tall) => setLength(tall)}
        onLayout={({ nativeEvent }) => setRoom(nativeEvent.layout.height)}
        onScroll={({ nativeEvent }) => setTop(nativeEvent.contentOffset.y)}
      >
        <View
          style={[STACK, { alignSelf: 'stretch' }]}
          onLayout={({ nativeEvent }) => setWords(nativeEvent.layout.height)}
        >
          {children}
          {sends && (
            <View style={STACK} onLayout={({ nativeEvent }) => setStart(nativeEvent.layout.y)}>
              {sends}
            </View>
          )}
        </View>
        {isTight && end}
      </ScrollView>
      {hasMore && (
        <Text variant="secondary" color="muted">
          Scroll to see the rest
        </Text>
      )}
      {!isTight && end}
    </View>
  );
}

/** What is said about a piece of work: where it is from, its words, and what was known before. */
function About({ item, folded }: { item: MobileBotItem; folded: boolean }) {
  const { said, isNews, found, isReading } = item;
  const words = itemWords(item);
  return (
    <>
      <AppLine item={item} />
      {said === 'always' && !isNews && <BotBubble>Will do, every time.</BotBubble>}
      {words && (isNews ? <Quote text={words} /> : <WorkWords words={words} folded={folded} />)}
      {found && <WorkWords words={found} folded={folded} />}
      {isReading && (
        <Text variant="secondary" color="muted" accessibilityLiveRegion="polite">
          {READING_REPLY}
        </Text>
      )}
    </>
  );
}

/** One piece of background work in the chat, as it stands: asked, working, stuck, done or failed.
 * Keyed by its state, so an answer given is over once the job moves on. */
export function BotWork({
  item,
  eager,
  refresh,
  folded = false,
  wasThere = false,
}: {
  item: MobileBotItem;
  /** Fetches its picture without being asked. */
  eager: boolean;
  refresh: () => void;
  /** On the message box, where there is little room: the answers stay in sight below what scrolls. */
  folded?: boolean;
  /** It didn't take the place of another one. */
  wasThere?: boolean;
}) {
  const action = useAction();
  const [answered, setAnswered] = useState(false);
  const { state, id } = item;
  const settled = useSettled(
    JSON.stringify([id, item.at, state, item.question, item.preview]),
    wasThere,
  );
  async function act(request: MobileRequest) {
    const reached = (await action.run(request)) !== undefined;
    if (reached) setAnswered(true);
    // Also after a refusal: the job moved on, so what stands here is old.
    refresh();
    return reached;
  }
  const props = { item, busy: action.busy || !settled, act };
  const underWay = state === 'queued' || state === 'running';
  const about = <About item={item} folded={folded} />;
  const sight = !underWay && <Sight item={item} eager={eager} />;
  const answers = (
    <>
      {underWay && !answered && <LiveLine {...props} />}
      {!answered && !underWay && <Answers {...props} />}
      {action.error && <Note error>{action.error}</Note>}
    </>
  );
  return (
    <View testID={`bot-item-${id}`} style={[STACK, folded && { flexShrink: 1 }]}>
      {folded ? (
        <Within answers={answers} sends={item.preview && sight}>
          {about}
          {!item.preview && sight}
        </Within>
      ) : (
        <>
          {about}
          {sight}
          {answers}
        </>
      )}
    </View>
  );
}

/** An ask behind the one on the message box, with nothing to press yet. It asks nothing, as the owner
 * would answer it first. All it would do stands here too: "yes, both" is a yes to it. */
function LaterAsk({ item }: { item: MobileBotItem }) {
  return (
    <View testID={`bot-item-${item.id}`} style={STACK}>
      <AppLine item={item} />
      <BotBubble>
        <Text
          variant="row"
          numberOfLines={3}
        >{`Next: ${item.state === 'waiting' ? item.title : itemWords(item)}`}</Text>
      </BotBubble>
      <AskPreview item={item} eager={false} />
    </View>
  );
}

/** Its work in the chat itself. The first ask stands on the message box, so one here comes later. */
export const TimelineWork = (props: ComponentProps<typeof BotWork>) =>
  asksOf([props.item]).length > 0 ? (
    <LaterAsk item={props.item} />
  ) : (
    <BotWork {...props} wasThere />
  );

function WorkWords({ words, folded }: { words: string; folded: boolean }) {
  const [open, setOpen] = useState(false);
  const canFold = folded && isLongAsk(words);
  return (
    <>
      <BotBubble>
        <Text variant="row" numberOfLines={canFold && !open ? 3 : undefined}>
          {words}
        </Text>
      </BotBubble>
      {canFold && (
        <BotChip onPress={() => setOpen(!open)}>{open ? 'Show less' : 'Show more'}</BotChip>
      )}
    </>
  );
}
