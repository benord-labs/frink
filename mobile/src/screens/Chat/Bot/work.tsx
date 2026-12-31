import { type ComponentProps, useState } from 'react';
import { View } from 'react-native';
import { Square } from 'lucide-react-native';
import { askWords, asksOf, isLongAsk, READING_REPLY } from '@frink/shared/lib/bot/queue';
import { repliesAt } from '@frink/shared/lib/bot/replies';
import { sitesText } from '@frink/shared/lib/bot/sites-text';
import type { MobileBotItem } from '@frink/shared/types/remote/mobile-bot';
import type { MobileRequest } from '@frink/shared/types/remote/mobile';
import { useAction } from '../../../lib/connection';
import { Button } from '../../../ui/button';
import { PulseDot } from '../../../ui/glyphs';
import { Text } from '../../../ui/text';
import { radius, space, useTheme } from '../../../ui/theme';
import { Note } from '../note';
import { BotBubble, BotChip } from './bubble';
import { AppLine, AskPreview, JobPicture, ResultCard } from './cards';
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
  const page = pageAsk(props.item);
  return (
    <>
      {page && <BotBubble>{page}</BotBubble>}
      <Chips>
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
  const { state, isNews, hasPicture } = item;
  if (state === 'waiting') return <AskPreview item={item} eager={eager} />;
  if (state === 'done' && !isNews) return <ResultCard item={item} eager={eager} />;
  return hasPicture ? <JobPicture item={item} eager={eager} /> : null;
}

/** One piece of background work in the chat, as it stands: asked, working, stuck, done or failed.
 * Keyed by its state, so an answer given is over once the job moves on. */
export function BotWork({
  item,
  eager,
  refresh,
  folded = false,
}: {
  item: MobileBotItem;
  /** Fetches its picture without being asked. */
  eager: boolean;
  refresh: () => void;
  folded?: boolean;
}) {
  const action = useAction();
  const [answered, setAnswered] = useState(false);
  const { state, said, id, isNews } = item;
  async function act(request: MobileRequest) {
    const reached = (await action.run(request)) !== undefined;
    if (reached) setAnswered(true);
    // Also after a refusal: the job moved on, so what stands here is old.
    refresh();
    return reached;
  }
  const props = { item, busy: action.busy, act };
  const words = itemWords(item);
  const underWay = state === 'queued' || state === 'running';
  return (
    <View testID={`bot-item-${id}`} style={{ alignItems: 'flex-start', gap: 7 }}>
      <AppLine item={item} />
      {said === 'always' && !isNews && <BotBubble>Will do, every time.</BotBubble>}
      {words && (isNews ? <Quote text={words} /> : <WorkWords words={words} folded={folded} />)}
      {item.isReading && (
        <Text variant="secondary" color="muted" accessibilityLiveRegion="polite">
          {READING_REPLY}
        </Text>
      )}
      {!underWay && <Sight item={item} eager={eager} />}
      {underWay && !answered && <LiveLine {...props} />}
      {!answered && !underWay && <Answers {...props} />}
      {action.error && <Note error>{action.error}</Note>}
    </View>
  );
}

/** An ask behind the one on the message box: what it is about, with nothing to press yet. */
function LaterAsk({ item }: { item: MobileBotItem }) {
  return (
    <View testID={`bot-item-${item.id}`} style={{ alignItems: 'flex-start', gap: 7 }}>
      <AppLine item={item} />
      <BotBubble>
        <Text variant="row" numberOfLines={3}>{`Next: ${askWords(item)}`}</Text>
      </BotBubble>
    </View>
  );
}

/** Its work in the chat itself. The first ask stands on the message box, so one here comes later. */
export const TimelineWork = (props: ComponentProps<typeof BotWork>) =>
  asksOf([props.item]).length > 0 ? <LaterAsk item={props.item} /> : <BotWork {...props} />;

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
