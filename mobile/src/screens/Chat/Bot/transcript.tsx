import { useMemo, useRef, type ReactNode } from 'react';
import { Animated, View } from 'react-native';
import { outsideQueue } from '@frink/shared/lib/bot/queue';
import { dayText, liftOpen, weave, type Woven } from '@frink/shared/lib/bot/weave';
import type { MobileActivity } from '@frink/shared/types/remote/mobile';
import type { MobileBotItem } from '@frink/shared/types/remote/mobile-bot';
import type { PendingMessage } from '../../../lib/chat/pending';
import { useLoop } from '../../../ui/glyphs';
import { Markdown } from '../../../ui/Markdown';
import { Text } from '../../../ui/text';
import { useTheme } from '../../../ui/theme';
import { PendingCaption } from '../Message';
import { AgentRow } from '../Message/agent-row';
import { AnsweredCard } from '../Message/answered-card';
import { Attachments, type ChatPictures } from '../Message/attachments';
import { attachmentsOf, contentGroups, type Group } from '../Message/parts';
import { useAnswerStart } from '../Message/use-answer-start';
import { LinkedChats } from '../LinkedChats';
import { BotBubble, OwnBubble } from './bubble';
import { BotHello } from './hello';
import { doingNow } from './doing';
import { eagerWork, groupTurns, startsTurn, type BotTurn } from './turns';
import type { BotChat } from './use-bot-chat';
import { LiveWords, TimelineWork } from './work';

const NO_ITEMS: MobileBotItem[] = [];

function Day({ at }: { at: number }) {
  return (
    <Text variant="secondary" color="muted" style={{ textAlign: 'center', paddingTop: 6 }}>
      {dayText(at, Date.now())}
    </Text>
  );
}

function TypingDot({ at }: { at: number }) {
  const t = useTheme();
  const loop = useLoop(1_100, true);
  const inputRange = [0, at, at + 0.15, at + 0.3, 1];
  const translateY = loop.interpolate({ inputRange, outputRange: [0, 0, -4, 0, 0] });
  return (
    <Animated.View
      style={{
        width: 7,
        height: 7,
        borderRadius: 4,
        backgroundColor: t.muted,
        transform: [{ translateY }],
      }}
    />
  );
}

/** Three dots until its reply has something to show. */
function Typing() {
  return (
    <BotBubble>
      <View
        accessible
        accessibilityLabel="Typing"
        style={{ height: 21, flexDirection: 'row', alignItems: 'center', gap: 4 }}
      >
        <TypingDot at={0.1} />
        <TypingDot at={0.25} />
        <TypingDot at={0.4} />
      </View>
    </BotBubble>
  );
}

type Shown = Exclude<Group, { type: 'tools' | 'work' }>;
const isShown = (group: Group): group is Shown => group.type !== 'tools' && group.type !== 'work';

/** One stretch of a message: a bubble, pictures, answered questions, or a sub-agent it asked. */
function BotGroup({
  message,
  group,
  bot,
  pictures,
}: {
  message: PendingMessage;
  group: Shown;
  bot: BotChat;
  pictures: ChatPictures;
}) {
  if (group.type === 'agent') return <AgentRow agent={group.agent} inBot />;
  if (group.type === 'answered') return <AnsweredCard answered={group.answered} />;
  if (group.type === 'pictures')
    return (
      <Attachments messageId={message.id} items={group.items} end={false} pictures={pictures} />
    );
  if (message.role === 'user' || group.type === 'steer')
    return (
      <View style={{ alignItems: 'flex-end', opacity: message.pending ? 0.6 : 1 }}>
        <OwnBubble
          colour={bot.look.colour}
          text={group.text}
          runs={group.type === 'plan' ? undefined : group.runs}
        />
      </View>
    );
  return (
    <BotBubble>
      <Markdown content={group.text} />
    </BotBubble>
  );
}

/** A message as a texted one: only the words, and any sub-agent it asked. What else it did for them
 * is the live line's to say, and its remarks on the way go once it has answered. */
function BotMessage({
  message,
  activity,
  isNewest,
  bot,
  pictures,
  onRetry,
  onDiscard,
}: {
  message: PendingMessage;
  /** What the chat does with this message now: idle for any but the newest reply. */
  activity: MobileActivity;
  /** Nothing has been said since. */
  isNewest: boolean;
  bot: BotChat;
  pictures: ChatPictures;
  onRetry: (id: string) => void;
  onDiscard: (id: string) => void;
}) {
  const own = message.role === 'user';
  const attachments = attachmentsOf(message);
  const answerAt = useAnswerStart(message, activity);
  const { answered } = message;
  const groups: Shown[] = answered
    ? [{ type: 'answered', answered }]
    : contentGroups(message, answerAt).filter(isShown);
  if (!groups.length && !attachments.length) return null;
  return (
    <View testID={`message-${message.id}`} style={{ gap: 6 }}>
      <Attachments messageId={message.id} items={attachments} end={own} pictures={pictures} />
      <LinkedChats
        text={own ? '' : message.text}
        isNewest={isNewest}
        isRunning={activity === 'running'}
      >
        {groups.map((group, index) => (
          <BotGroup
            key={`${group.type}-${index}`}
            message={message}
            group={group}
            bot={bot}
            pictures={pictures}
          />
        ))}
      </LinkedChats>
      {message.pending && (
        <View style={{ alignItems: 'flex-end' }}>
          <PendingCaption
            message={message}
            name={bot.look.name}
            onRetry={onRetry}
            onDiscard={onDiscard}
          />
        </View>
      )}
    </View>
  );
}

/** When each message still being answered was first seen here; its reply has no time until it is over. */
function useFirstSeen(messages: PendingMessage[], running: boolean) {
  const firstSeen = useRef(new Map<string, number>()).current;
  const last = messages.findLast(startsTurn);
  if (last && (running || last.pending) && !firstSeen.has(last.id))
    firstSeen.set(last.id, Date.now());
  return firstSeen;
}

/** The bot's chat: what was said, with its background work in between at its time. */
export function BotTranscript({
  bot,
  messages,
  pictures,
  activityOf,
  running,
  hasOlder,
  renderMessage,
  renderWork,
  onSay,
  onRetry,
  onDiscard,
}: {
  bot: BotChat;
  messages: PendingMessage[];
  pictures: ChatPictures;
  activityOf: (message: PendingMessage) => MobileActivity;
  running: boolean;
  /** Older messages are not loaded yet, so what is over from before the first one waits for them. */
  hasOlder: boolean;
  /** Wraps a message so the scroll keeper can measure it. */
  renderMessage: (id: string, children: ReactNode) => ReactNode;
  /** The same for a piece of its work, so the chat can open on it. */
  renderWork: (id: string, children: ReactNode) => ReactNode;
  /** Sends a suggestion as the first message. */
  onSay: (text: string) => void;
  onRetry: (id: string) => void;
  onDiscard: (id: string) => void;
}) {
  const { home, refresh, jump } = bot;
  const items = home?.items ?? NO_ITEMS;
  const turns = groupTurns(messages, useFirstSeen(messages, running));
  const all = weave(turns, outsideQueue(items, jump?.id ?? null));
  const woven = hasOlder ? liftOpen(all, jump?.id ?? null) : all;
  const eager = useMemo(() => eagerWork(items), [items]);
  const entries = (list: Woven<MobileBotItem>[] = []) =>
    list.map((entry) =>
      entry.kind === 'day' ? (
        <Day key={`day-${entry.at}`} at={entry.at} />
      ) : (
        renderWork(
          entry.item.id,
          <TimelineWork
            key={`${entry.item.state}:${entry.item.at}`}
            item={entry.item}
            eager={eager.has(entry.item.id)}
            refresh={refresh}
          />,
        )
      ),
    );
  if (home && !turns.length && !items.length && !hasOlder)
    return (
      <>
        <BotHello bot={bot} onSay={onSay} />
        <LoginNeeded home={home} />
      </>
    );
  return (
    <View style={{ gap: 14 }}>
      {entries(woven.before)}
      {turns.map((turn, index) => {
        const day = woven.days.get(turn.id);
        return (
          <View key={turn.id} style={{ gap: 14 }}>
            {day !== undefined && <Day at={day} />}
            {turn.messages.map((message) =>
              renderMessage(
                message.id,
                <BotMessage
                  message={message}
                  activity={activityOf(message)}
                  isNewest={message.id === messages.at(-1)?.id}
                  bot={bot}
                  pictures={pictures}
                  onRetry={onRetry}
                  onDiscard={onDiscard}
                />,
              ),
            )}
            {running && index === turns.length - 1 && <Doing bot={bot} turn={turn} />}
            {entries(woven.after.get(turn.id))}
          </View>
        );
      })}
      <LoginNeeded home={home} />
    </View>
  );
}

const LoginNeeded = ({ home }: Pick<BotChat, 'home'>) =>
  home?.needsLogin ? (
    <BotBubble>I need your Claude login to think. Connect it on your computer.</BotBubble>
  ) : null;

/** That it is on it, until it says something. */
function Doing({ bot, turn }: { bot: BotChat; turn: BotTurn }) {
  const doing = doingNow(turn, bot.home?.doing);
  if (doing === 'typing') return <Typing />;
  return doing && <LiveWords words={doing.words} />;
}
