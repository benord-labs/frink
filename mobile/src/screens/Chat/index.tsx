import { useRoute, type RouteProp } from '@react-navigation/native';
import { useHeaderHeight } from '@react-navigation/elements';
import { useAnimatedHeaderHeight } from '@react-navigation/native-stack';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Animated,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  RefreshControl,
  ScrollView,
  useWindowDimensions,
  View,
  type KeyboardEventName,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { formatWorkingLabel } from '@frink/shared/lib/elapsed-time/format-elapsed-time';
import type { MobileActivity } from '@frink/shared/types/remote/mobile';
import { mergeTranscript } from '../../lib/chat/pending';
import { useChatStream } from '../../lib/chat/use-chat-stream';
import { useResource } from '../../lib/connection';
import { useAlertAnswer } from '../../lib/notifications/alert-open';
import { voiceModeSupported } from '../../lib/voice/mode/use-voice-mode';
import { closeDeletedChat } from '../../navigation/after-chat-deletion';
import { useRootNavigation, type DecisionTarget, type RootRoutes } from '../../navigation/routes';
import { confirmProviderSwitch } from '../../ui/confirm';
import { GlassSurface } from '../../ui/material';
import { ResourceStatus } from '../../ui/resource-status';
import { Screen } from '../../ui/screen';
import { GUTTER, space, useTheme } from '../../ui/theme';
import { NewChat } from '../NewChat';
import { BotCustomize } from './Bot/customize';
import { BotQueue, queueRoom } from './Bot/queue';
import { useBotChat } from './Bot/use-bot-chat';
import { chatPollInterval, decisionStillOpen, showsComposer } from './chat-state';
import { Composer, useComposerAttachments, useComposerState, useSharedInto } from './Composer';
import { ComposerShade } from './composer-shade';
import { useExecutionReady, useKeyboardShown } from './environment';
import { SubChatTabs, useChatHeader, type TitleInfo } from './header';
import { JumpBar, Transcript } from './transcript';
import { useChatActions } from './use-chat-actions';
import { useChatHistory } from './use-chat-history';
import { useTranscriptScroll } from './use-transcript-scroll';
import { useTurnClock } from './use-turn-clock';

const ios = Platform.OS === 'ios';

/** While the computer pushes changes the stream is the chat's only writer: polls stop and a
 * refresh takes a fresh copy through it. Otherwise busy chats poll faster than idle ones. */
export function useChatResource(id: string, subChatId: string | undefined) {
  const [activity, setActivity] = useState<MobileActivity>();
  const [live, setLive] = useState(false);
  const resource = useResource(
    { type: 'chat', id, subChatId },
    { interval: chatPollInterval(activity), enabled: !live },
  );
  const refresh = useChatStream(id, subChatId, resource, setLive);
  const latest = resource.data?.activity;
  useEffect(() => setActivity(latest), [latest]);
  const reload = live ? refresh : resource.refresh;
  // An answer sent from the alert lands after the chat opened, so read the closed request again.
  const answered = useAlertAnswer(id);
  useEffect(() => {
    if (answered) reload();
  }, [answered]);
  return live ? { ...resource, refresh, pull: refresh } : resource;
}

/**
 * What must stay in sight while the transcript follows the newest message: the offline banner and
 * the conversation tabs. Pinned under the navigation bar on a glass band the transcript scrolls
 * beneath.
 */
function PinnedStrip({
  onHeight,
  children,
}: {
  onHeight: (height: number) => void;
  children: ReactNode;
}) {
  // Only iOS draws its header over the screen; elsewhere the screen starts below it. The header
  // height is natively driven, and native animation can move a view but not set its `top`.
  const headerHeight = useAnimatedHeaderHeight();
  return (
    <Animated.View
      pointerEvents="box-none"
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        transform: ios ? [{ translateY: headerHeight }] : undefined,
      }}
    >
      <View
        pointerEvents="box-none"
        onLayout={(event) => onHeight(event.nativeEvent.layout.height)}
      >
        {children && (
          <GlassSurface
            style={{
              borderRadius: 0,
              borderTopWidth: 0,
              borderLeftWidth: 0,
              borderRightWidth: 0,
              paddingBottom: space.xs,
            }}
          >
            {children}
          </GlassSurface>
        )}
      </View>
    </Animated.View>
  );
}

/**
 * The header, with the running turn's clock. Ticking here each second redraws only this, not
 * the conversation under it.
 */
function ChatHeader({
  title,
  since,
  onDelete,
  onCustomize,
}: {
  title: Omit<TitleInfo, 'elapsed'>;
  since: number | null;
  onDelete: (() => Promise<void>) | null;
  onCustomize?: () => void;
}) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (since === null) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [since]);
  // Opened midway, the start is unknown, so it says no time rather than a wrong one.
  const elapsed = formatWorkingLabel(since === null ? 0 : now - since);
  useChatHeader({ ...title, elapsed }, onDelete, onCustomize);
  return null;
}

function ChatView({
  id,
  opened,
  initialSubChatId,
  decisionTarget,
}: {
  id: string;
  /** What its row or an alert said of the bot's chat. */
  opened: Pick<NonNullable<RootRoutes['Chat']>, 'bot' | 'botItem'>;
  initialSubChatId?: string;
  decisionTarget?: DecisionTarget;
}) {
  const t = useTheme();
  const navigation = useRootNavigation();
  const insets = useSafeAreaInsets();
  const headerHeight = useHeaderHeight();
  const keyboard = useKeyboardShown();
  const [composerHeight, setComposerHeight] = useState(0);
  const { fontScale } = useWindowDimensions();
  const [room, setRoom] = useState(0);
  const [subChatId, setSubChatId] = useState(initialSubChatId);
  const target = subChatId && subChatId !== initialSubChatId ? undefined : decisionTarget;
  const resource = useChatResource(id, subChatId);
  const { data } = resource;
  const bot = useBotChat(id, data, opened);
  const [customizing, setCustomizing] = useState(false);
  const openCustomize = useCallback(() => setCustomizing(true), []);
  const [stripHeight, setStripHeight] = useState(0);
  const executionReady = useExecutionReady();
  const kind = data?.kind;
  const flowRun = kind === 'flow';
  const projects = useResource({ type: 'projects' }, { interval: 60_000 });
  const project = projects.data?.find((entry) => entry.id === data?.chat.projectId)?.name;
  const conversation = data?.subChatId ?? subChatId;
  const draft = JSON.stringify(['chat', id, conversation ?? 'loading']);
  const history = useChatHistory(id, data?.messages);
  const composerState = useComposerState(id, data?.subChatId);
  const attachments = useComposerAttachments(
    data ? { chatId: id, subChatId: data.subChatId } : null,
  );
  const targetOpen = decisionStillOpen(data, target);
  const jump = target ? null : bot?.jump;
  const scrolling = useTranscriptScroll(
    !!data,
    jump ? { type: 'bot', id: jump.id } : target,
    !!jump || targetOpen,
  );
  useEffect(() => {
    if (jump) scrolling.toTarget(jump.isAsked);
  }, [jump]);
  const tabs = !!data && data.subChats.length > 1;
  // The strip and the message box are the transcript's insets; when one of them grows or shrinks,
  // keep the reader's place (or the newest message in view) rather than letting the text jump.
  const { restorePosition } = scrolling;
  useEffect(() => void restorePosition(), [stripHeight, composerHeight]);
  useEffect(() => {
    if (!ios) return;
    const events = ['keyboardDidShow', 'keyboardDidHide'] satisfies KeyboardEventName[];
    const subscriptions = events.map((event) =>
      Keyboard.addListener(event, () => void restorePosition()),
    );
    return () => subscriptions.forEach((subscription) => subscription.remove());
  }, [restorePosition]);
  const clock = useTurnClock(data?.activity, `${id}:${data?.subChatId}`, resource.updatedAt);
  const actions = useChatActions({
    chatId: id,
    subChatId: conversation,
    data,
    draft,
    attachments,
    flowRun,
    refresh: () => {
      resource.refresh();
      bot?.refresh();
    },
    onSent: () => {
      if (data?.activity === 'idle') clock.started();
      scrolling.latest();
    },
    onDeleted: () => closeDeletedChat(navigation, id),
  });
  function switchConversation(next: string) {
    if (actions.busy || next === data?.subChatId) return;
    history.reset();
    setSubChatId(next);
    scrolling.reset();
  }
  const messages = mergeTranscript(history.messages, actions.pending);
  const own = messages.filter(({ role }) => role === 'user').map(({ id }) => id);
  const composer = data && showsComposer(data);
  const input = useSharedInto(bot && composer ? draft : null, attachments);
  const bottom = keyboard ? space.sm : Math.max(insets.bottom, space.sm);
  const note =
    actions.note ?? (composerState.error ? { text: composerState.error, error: true } : null);
  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={ios ? 'padding' : undefined}>
      <ChatHeader
        title={{
          name: bot?.look.name ?? data?.chat.name ?? 'Frink',
          kind,
          project,
          activity: data?.activity,
          isWaiting: !!data && data.questions.length + data.permissions.length > 0,
          bot,
        }}
        since={clock.since}
        onDelete={data && !bot ? actions.remove : null}
        onCustomize={bot?.home?.replyTimes && openCustomize}
      />
      {customizing && bot?.home?.replyTimes && (
        <BotCustomize
          replyTimes={bot.home.replyTimes}
          asksToSend={bot.home.asksToSend}
          comingUp={bot.home.comingUp}
          onSaved={bot.refresh}
          onClose={() => setCustomizing(false)}
        />
      )}
      <View style={{ flex: 1 }}>
        <ScrollView
          ref={scrolling.scrollRef}
          {...scrolling.scrollProps}
          contentInsetAdjustmentBehavior="never"
          automaticallyAdjustsScrollIndicatorInsets={false}
          scrollIndicatorInsets={{ top: (ios ? headerHeight : 0) + stripHeight, bottom }}
          onLayout={() => void scrolling.restorePosition()}
          keyboardDismissMode="interactive"
          keyboardShouldPersistTaps="handled"
          refreshControl={
            <RefreshControl
              refreshing={resource.refreshing}
              onRefresh={resource.pull}
              tintColor={t.muted}
            />
          }
          contentContainerStyle={{
            // Native scrollToEnd clamps to zero, so the glass bar's clearance belongs to content.
            paddingTop: (ios ? headerHeight : 0) + stripHeight,
            paddingBottom: (composer ? composerHeight : 0) + space.xl + bottom,
          }}
        >
          <View
            style={{
              width: '100%',
              maxWidth: 720,
              alignSelf: 'center',
              paddingHorizontal: GUTTER,
              paddingTop: space.lg,
            }}
          >
            {data ? (
              <Transcript
                data={data}
                bot={bot}
                messages={messages}
                history={history}
                scrolling={scrolling}
                targetResolved={!!target && !targetOpen}
                onAnswered={resource.refresh}
                onRetry={actions.retry}
                onDiscard={actions.discard}
                onSay={actions.say}
              />
            ) : (
              !resource.error && <ActivityIndicator color={t.muted} style={{ paddingTop: 120 }} />
            )}
          </View>
        </ScrollView>
        <PinnedStrip onHeight={setStripHeight}>
          {(resource.error || tabs) && (
            <>
              <ResourceStatus {...resource} />
              {data && <SubChatTabs data={data} onChange={switchConversation} />}
            </>
          )}
        </PinnedStrip>
        {/* Where readable space starts. The strip itself can't say: native code moves it, and it
            measures as if it had not moved yet for a while after the chat opens. */}
        <View
          ref={scrolling.edgeRef}
          collapsable={false}
          pointerEvents="none"
          style={{ position: 'absolute', top: (ios ? headerHeight : 0) + stripHeight }}
        />
        {composer && <ComposerShade height={composerHeight + bottom} />}
        <View
          pointerEvents="box-none"
          onLayout={(event) => setRoom(event.nativeEvent.layout.height)}
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            // Never behind the header: what the bot asks gives way first, as when the keyboard is up.
            top: (ios ? headerHeight : 0) + space.sm,
            bottom,
            justifyContent: 'flex-end',
            paddingHorizontal: 10,
            gap: 10,
          }}
        >
          {scrolling.showLatest && (
            <JumpBar
              onLatest={scrolling.latest}
              onOwn={
                own.length && scrolling.hasAbove
                  ? () => void scrolling.toMessageAbove(own)
                  : undefined
              }
            />
          )}
          {composer && (
            <View
              testID="composer"
              onLayout={(event) => setComposerHeight(event.nativeEvent.layout.height)}
              style={{
                width: '100%',
                maxWidth: 720,
                alignSelf: 'center',
                flexShrink: 1,
                // With too little room for all of it, Send stays in sight and not below the keyboard.
                justifyContent: 'flex-end',
              }}
            >
              {bot && <BotQueue bot={bot} />}
              <Composer
                activity={data.activity}
                executionReady={executionReady}
                flowRun={flowRun}
                busy={actions.busy}
                note={note}
                draft={draft}
                onSend={actions.submit}
                onStop={actions.stop}
                // The bot picks what it thinks with, as on the computer.
                composer={bot ? undefined : composerState.composer}
                name={bot?.look.name}
                attachments={attachments}
                input={input}
                room={room && room - (bot ? queueRoom(bot, fontScale) : 0)}
                onUpdate={(patch) => composerState.change({ type: 'updateComposer', patch })}
                onMode={(mode) => composerState.change({ type: 'setMode', mode })}
                onAccount={(accountId) => {
                  const { account, accounts = [] } = composerState.composer ?? {};
                  const to = accounts.find((row) => row.id === accountId)?.type;
                  void confirmProviderSwitch(account?.type, to).then(
                    (ok) => ok && composerState.change({ type: 'setAccount', accountId }),
                  );
                }}
                onVoice={
                  voiceModeSupported
                    ? () => navigation.navigate('Voice', { id, subChatId: data.subChatId })
                    : undefined
                }
              />
            </View>
          )}
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

/** An existing conversation, or the blank composer when no chat is named. */
export function ChatScreen() {
  const { params } = useRoute<RouteProp<RootRoutes, 'Chat'>>();
  return (
    <Screen atmosphere>
      {params?.id ? (
        <ChatView
          key={params.id}
          id={params.id}
          opened={params}
          initialSubChatId={params.subChatId}
          decisionTarget={params.decisionTarget}
        />
      ) : (
        <NewChat key={params?.projectId ?? 'new'} requestedProjectId={params?.projectId} />
      )}
    </Screen>
  );
}
