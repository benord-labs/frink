import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, View } from 'react-native';
import { ArrowDown, History, MessageSquare } from 'lucide-react-native';
import type { MobileChatDetail } from '@frink/shared/types/remote/mobile';
import type { PendingMessage } from '../../lib/chat/pending';
import { EmptyState } from '../../ui/list';
import { GlassSurface } from '../../ui/material';
import { Text } from '../../ui/text';
import { radius, space, useTheme } from '../../ui/theme';
import { BotTranscript } from './Bot/transcript';
import type { BotChat } from './Bot/use-bot-chat';
import { Message } from './Message';
import { newestPictures } from './Message/parts';
import { Note } from './note';
import { PermissionForm, QuestionForm } from './questions';
import type { useChatHistory } from './use-chat-history';
import type { useTranscriptScroll } from './use-transcript-scroll';

type Scrolling = ReturnType<typeof useTranscriptScroll>;
type History = ReturnType<typeof useChatHistory>;
/** Pictures of a chat fetched unasked. */
const EAGER_PICTURES = 3;

/** Wraps a transcript item so the scroll keeper can measure it and settle after it lays out. */
function Measured({
  testID,
  register,
  scrolling,
  children,
}: {
  testID?: string;
  register: (view: View | null) => void;
  scrolling: Scrolling;
  children: ReactNode;
}) {
  return (
    <View
      testID={testID}
      collapsable={false}
      ref={register}
      onLayout={() => void scrolling.restorePosition()}
    >
      {children}
    </View>
  );
}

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

/** What the chat waits for the reader to answer. */
function Decisions({
  data: { questions, permissions },
  name,
  scrolling,
  onAnswered,
}: {
  data: MobileChatDetail;
  name: string | undefined;
  scrolling: Scrolling;
  onAnswered: () => void;
}) {
  return (
    <>
      {questions.map((question) => (
        <Measured
          key={question.id}
          testID={`decision-question-${question.id}`}
          register={(view) => scrolling.registerDecision('question', question.id, view)}
          scrolling={scrolling}
        >
          <QuestionForm prompt={question} name={name} onAnswered={onAnswered} />
        </Measured>
      ))}
      {permissions.map((permission) => (
        <Measured
          key={permission.requestId}
          testID={`decision-permission-${permission.requestId}`}
          register={(view) => scrolling.registerDecision('permission', permission.requestId, view)}
          scrolling={scrolling}
        >
          <PermissionForm prompt={permission} name={name} onAnswered={onAnswered} />
        </Measured>
      ))}
    </>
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
              latest={message.id === latestReply}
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

/** Floats above the composer once the reader has scrolled away from the newest message.
 *  The arrow sits in a View: a bare svg paints under the web preview's blur layer. */
export function LatestChip({ onPress }: { onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Latest"
      onPress={onPress}
      style={({ pressed }) => ({ alignSelf: 'center', opacity: pressed ? 0.8 : 1 })}
    >
      <GlassSurface
        style={{
          height: 36,
          paddingHorizontal: 14,
          borderRadius: radius.pill,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
        }}
      >
        <View>
          <ArrowDown size={15} color={t.text} strokeWidth={2.2} />
        </View>
        <Text variant="secondary" style={{ fontWeight: '600' }}>
          Latest
        </Text>
      </GlassSurface>
    </Pressable>
  );
}
