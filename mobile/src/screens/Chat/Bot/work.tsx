import { useState } from 'react';
import { Linking, View } from 'react-native';
import { ArrowUp, Square } from 'lucide-react-native';
import { sitesText } from '@frink/shared/lib/bot/sites-text';
import type { MobileBotItem } from '@frink/shared/types/remote/mobile-bot';
import type { MobileRequest } from '@frink/shared/types/remote/mobile';
import { useAction } from '../../../lib/connection';
import { useDraft } from '../../../lib/drafts';
import { Button, IconButton } from '../../../ui/button';
import { PulseDot } from '../../../ui/glyphs';
import { safeWebLink } from '../../../ui/Markdown/sanitize';
import { Text } from '../../../ui/text';
import { radius, space, useTheme } from '../../../ui/theme';
import { Note } from '../note';
import { Picture } from '../picture';
import { AnswerField, AnswerRow } from '../questions';
import { BotBubble, BotChip } from './bubble';
import { appNews, itemWords, pageAsk } from './words';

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
function Quote({ text, testID }: { text: string; testID?: string }) {
  const t = useTheme();
  return (
    <View
      testID={testID}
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
  const { id, always, preview } = item;
  const rules = always && `${sitesText(always.sites)}: ${always.why}`;
  return (
    <>
      {preview && <Quote text={preview} testID="bot-preview" />}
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

/** A question, answered right here. */
function Question(props: StateProps) {
  const { item, busy, act } = props;
  const draft = useDraft(JSON.stringify(['bot-answer', item.id, item.at]), '');
  const text = draft.value.trim();
  async function send() {
    if (await act({ type: 'botAnswer', id: item.id, text })) draft.clear(draft.requestId);
  }
  return (
    <>
      <View style={{ alignSelf: 'stretch' }}>
        <AnswerRow
          send={
            <IconButton
              icon={ArrowUp}
              label="Send answer"
              tone="inverse"
              size={36}
              disabled={busy || !text}
              onPress={() => void send()}
            />
          }
        >
          <AnswerField
            accessibilityLabel={`Answer: ${itemWords(item)}`}
            placeholder="Your answer"
            value={draft.value}
            onChangeText={draft.update}
            editable={!busy}
            maxLength={4000}
            multiline
          />
        </AnswerRow>
      </View>
      <Chips>
        <NotNow {...props} />
      </Chips>
    </>
  );
}

/** The one line a job has while it works. */
function LiveLine({ item: { id, state, doing }, busy, act }: StateProps) {
  const t = useTheme();
  const words = state === 'queued' ? 'Up next' : (doing ?? 'Getting started');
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
  if (!page && props.item.ask === 'question') return <Question {...props} />;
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
  const { id, state, proofLink } = item;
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
  if (state === 'done' && proofLink && safeWebLink(proofLink))
    return (
      <Chips>
        <BotChip onPress={() => void Linking.openURL(proofLink).catch(() => {})}>See it</BotChip>
      </Chips>
    );
  return null;
}

/** One piece of background work in the chat, as it stands: asked, working, stuck, done or failed.
 * Keyed by its state, so an answer given is over once the job moves on. */
export function BotWork({
  item,
  eager,
  refresh,
}: {
  item: MobileBotItem;
  /** Fetches its picture without being asked. */
  eager: boolean;
  refresh: () => void;
}) {
  const action = useAction();
  const [answered, setAnswered] = useState(false);
  const { app, state, said, hasPicture, id, title, isNews } = item;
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
      {app && (
        <Text variant="secondary" color="muted" style={{ paddingHorizontal: 2, paddingTop: 6 }}>
          <Text variant="secondary" style={{ fontWeight: '600' }}>
            {app.name}
          </Text>
          {` ${appNews(item)}`}
        </Text>
      )}
      {said === 'always' && !isNews && <BotBubble>Will do, every time.</BotBubble>}
      {words && (isNews ? <Quote text={words} /> : <BotBubble>{words}</BotBubble>)}
      {hasPicture && !underWay && (
        <Picture
          source={{ type: 'botPicture', id }}
          label={title}
          eager={eager}
          renderChip={(show) => <BotChip onPress={show}>Show picture</BotChip>}
          missing={
            <Text variant="secondary" color="muted">
              There’s a picture. See it on your computer.
            </Text>
          }
        />
      )}
      {underWay && !answered && <LiveLine {...props} />}
      {!answered && !underWay && <Answers {...props} />}
      {action.error && <Note error>{action.error}</Note>}
    </View>
  );
}
