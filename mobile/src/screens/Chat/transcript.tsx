import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';
import { ArrowDown, ArrowUp, History, MessageSquare, type LucideIcon } from 'lucide-react-native';
import type { MobileActivity, MobileChatDetail } from '@frink/shared/types/remote/mobile';
import type { PendingMessage } from '../../lib/chat/pending';
import { EmptyState } from '../../ui/list';
import { GlassSurface } from '../../ui/material';
import { Text } from '../../ui/text';
import { radius, space, useTheme } from '../../ui/theme';
import { BotTranscript } from './Bot/transcript';
import type { BotChat } from './Bot/use-bot-chat';
import { Message } from './Message';
import { newestPictures } from './Message/parts';
import { Decisions, Measured } from './Decision';
import { Note } from './note';
import type { useChatHistory } from './use-chat-history';
import type { Scrolling } from './use-transcript-scroll';

type History = ReturnType<typeof useChatHistory>;
/** Pictures of a chat fetched unasked. */
const EAGER_PICTURES = 3;

function EarlierButton({ history, onPress }: { history: History; onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Load earlier messages"
      accessibilityState={{ busy: history.loading }}
      disabled={history.loading}
      onPress={onPress}
      style={({ pressed }) => ({
        alignSelf: 'center',
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        height: 32,
        paddingHorizontal: space.md,
        borderRadius: radius.pill,
        backgroundColor: t.fill,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      {history.loading ? (
        <ActivityIndicator size="small" color={t.muted} />
      ) : (
        <History size={14} color={t.muted} strokeWidth={2} />
      )}
      <Text variant="secondary" color="secondary" style={{ fontWeight: '500' }}>
        {history.loading ? 'Loading…' : 'Earlier messages'}
      </Text>
    </Pressable>
  );
}

const planOf = ({ pendingPlanId, chat, subChatId }: MobileChatDetail, onDecided: () => void) =>
  pendingPlanId ? { id: pendingPlanId, chatId: chat.id, subChatId, onDecided } : undefined;

export function Transcript({
  data,
  bot,
  messages,
  history,
  scrolling,
  targetResolved,
  onAnswered,
  onRetry,
  onDiscard,
  onSay,
}: {
  data: MobileChatDetail;
  /** Set in the bot's own chat. */
  bot: BotChat | null;
  messages: PendingMessage[];
  history: History;
  scrolling: Scrolling;
  targetResolved: boolean;
  onAnswered: () => void;
  /** A message that failed to send: resend it, or drop it from this phone. */
  onRetry: (id: string) => void;
  onDiscard: (id: string) => void;
  /** Sends words the bot's empty chat suggests. */
  onSay: (text: string) => void;
}) {
  const empty = !bot && !messages.length && !data.questions.length && !data.permissions.length;
  const latestReply = messages.findLast((message) => message.role !== 'user')?.id;
  // Only the newest reply is being written, whatever this phone still sends after it.
  const newest = messages.findLast(({ pending }) => !pending)?.id;
  const activityOf = ({ id }: PendingMessage): MobileActivity =>
    id === newest ? data.activity : 'idle';
  const plan = planOf(data, onAnswered);
  const pictures = {
    chatId: data.chat.id,
    subChatId: data.subChatId,
    eager: newestPictures(messages, EAGER_PICTURES),
  };
  const measured = (id: string, children: ReactNode) => (
    <Measured
      key={id}
      register={(view) => scrolling.registerMessage(id, view)}
      scrolling={scrolling}
    >
      {children}
    </Measured>
  );
  return (
    <View style={{ gap: bot ? 14 : 28 }}>
      {targetResolved && (
        <Note>This was already answered on your computer. The chat is up to date.</Note>
      )}
      {data.hasMore && !history.done && (
        <EarlierButton
          history={history}
          onPress={() => void history.loadOlder(data.subChatId, scrolling.captureHistory)}
        />
      )}
      {history.error && <Note error>{history.error}</Note>}
      {empty && (
        <EmptyState
          icon={MessageSquare}
          title="No messages yet"
          detail="Send a message and Frink gets to work on your computer."
        />
      )}
      {bot ? (
        <BotTranscript
          bot={bot}
          messages={messages}
          pictures={pictures}
          activityOf={activityOf}
          running={data.activity === 'running'}
          hasOlder={data.hasMore && !history.done}
          renderMessage={measured}
          renderWork={(id, children) => (
            <Measured
              key={id}
              register={(view) => scrolling.registerDecision('bot', id, view)}
              scrolling={scrolling}
            >
              {children}
            </Measured>
          )}
          onSay={onSay}
          onRetry={onRetry}
          onDiscard={onDiscard}
        />
      ) : (
        messages.map((message) =>
          measured(
            message.id,
            <Message
              message={message}
              activity={activityOf(message)}
              latest={message.id === latestReply}
              isNewest={message.id === messages.at(-1)?.id}
              plan={plan}
              pictures={pictures}
              onRetry={onRetry}
              onDiscard={onDiscard}
            />,
          ),
        )
      )}
      {data.error && <Note error>{data.error}</Note>}
      <Decisions data={data} name={bot?.look.name} scrolling={scrolling} onAnswered={onAnswered} />
    </View>
  );
}

function JumpPart({
  label,
  accessibilityLabel = label,
  icon: Icon,
  onPress,
}: {
  label: string;
  accessibilityLabel?: string;
  icon: LucideIcon;
  onPress: () => void;
}) {
  const t = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      hitSlop={{ top: 6, bottom: 6 }}
      style={({ pressed }) => ({
        minHeight: 36,
        paddingHorizontal: 14,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        opacity: pressed ? 0.6 : 1,
      })}
    >
      {/* A bare svg paints under the web preview's blur layer. */}
      <View>
        <Icon size={15} color={t.text} strokeWidth={2.2} />
      </View>
      <Text variant="secondary" style={{ fontWeight: '600' }}>
        {label}
      </Text>
    </Pressable>
  );
}

/** Floats above the composer once the reader has scrolled away from the newest message. */
export function JumpBar({ onOwn, onLatest }: { onOwn?: () => void; onLatest: () => void }) {
  const t = useTheme();
  return (
    <GlassSurface style={{ alignSelf: 'center', borderRadius: radius.pill, flexDirection: 'row' }}>
      {onOwn && (
        <>
          <JumpPart
            label="Your message"
            accessibilityLabel="Go up to your message"
            icon={ArrowUp}
            onPress={onOwn}
          />
          <View style={{ width: 1, marginVertical: 10, backgroundColor: t.border }} />
        </>
      )}
      <JumpPart label="Latest" icon={ArrowDown} onPress={onLatest} />
    </GlassSurface>
  );
}
