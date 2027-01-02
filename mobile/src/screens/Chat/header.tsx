import { StackActions, useIsFocused, useRoute, type RouteProp } from '@react-navigation/native';
import type {
  NativeStackHeaderItem,
  NativeStackNavigationOptions,
} from '@react-navigation/native-stack';
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Keyboard, Platform, Pressable, ScrollView, View } from 'react-native';
import {
  ChevronDown,
  Inbox,
  SlidersHorizontal,
  SquarePen,
  Trash2,
  type LucideIcon,
} from 'lucide-react-native';
import type { MobileActivity, MobileChatDetail } from '@frink/shared/types/remote/mobile';
import { useChatChanges } from '../../lib/changes/use-chat-changes';
import { changeCount, countTurnEnd } from '../../lib/changes/view';
import { useOverview } from '../../lib/overview';
import { useRootNavigation, type RootRoutes } from '../../navigation/routes';
import { IconButton } from '../../ui/button';
import { PulseDot } from '../../ui/glyphs';
import { Text } from '../../ui/text';
import { GUTTER, radius, space, useTheme } from '../../ui/theme';
import { needsYouCount } from '../Queue/queue-view';
import { BotTitle, type BotTitleInfo } from './Bot/title';
import { headerState } from './chat-state';
import { Sheet } from './Composer/sheet';

export type TitleInfo = {
  name: string;
  kind: 'chat' | 'flow' | undefined;
  project: string | undefined;
  activity: MobileActivity | undefined;
  /** What a running turn says, clock included: "Working for 12s". */
  elapsed: string;
  /** A question or permission in it is open. */
  isWaiting?: boolean;
  /** The bot's own chat goes by its face. */
  bot?: BotTitleInfo | null;
};

type TitleValue = TitleInfo & { changes: string | null };
/**
 * The title's live values, outside the navigation options: the clock ticks every second while
 * Frink works, and re-setting options that often would rebuild the native header (and its menu).
 */
function createTitleStore() {
  let value: TitleValue = {
    name: '',
    kind: undefined,
    project: undefined,
    activity: undefined,
    elapsed: '',
    bot: null,
    changes: null,
  };
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next: TitleValue) {
      value = next;
      listeners.forEach((listener) => listener());
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
type TitleStore = ReturnType<typeof createTitleStore>;

function Dot() {
  return (
    <Text variant="label" color="muted" style={{ fontWeight: '500' }}>
      ·
    </Text>
  );
}

// Reason: Header states have browser tests; CRAP estimates zero without their coverage map.
// fallow-ignore-next-line complexity
function ChatSubtitle({ kind, project, ...live }: Omit<TitleInfo, 'name' | 'bot'>) {
  const t = useTheme();
  const state = headerState(live);
  const words = [kind === 'flow' && 'Flow', project].filter(Boolean);
  if (!words.length && !state) return null;
  return (
    <View testID="chat-subtitle" style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
      {words.length > 0 && (
        <Text
          variant="label"
          color="muted"
          numberOfLines={1}
          style={{ fontWeight: '500', flexShrink: 1 }}
        >
          {words.join(' · ')}
        </Text>
      )}
      {words.length > 0 && state && <Dot />}
      {state?.color === 'accent' && <PulseDot color={t.accent} size={6} />}
      {state && (
        <Text
          variant="label"
          color={state.color}
          numberOfLines={1}
          style={{ fontWeight: '500', flexShrink: 1 }}
        >
          {state.words}
        </Text>
      )}
    </View>
  );
}

/** The conversation title opens its actions; project and live status stay visible underneath. */
function ChatTitle({
  store,
  onChanges,
  onDelete,
}: {
  store: TitleStore;
  onChanges: () => void;
  onDelete?: () => Promise<void> | undefined;
}) {
  const t = useTheme();
  const [open, setOpen] = useState(false);
  const { changes, bot, ...title } = useSyncExternalStore(store.subscribe, store.get);
  const { name } = title;
  if (bot) return <BotTitle {...bot} />;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, maxWidth: 210 }}>
      <Pressable
        accessible
        accessibilityRole={onDelete ? 'button' : 'header'}
        accessibilityLabel={onDelete ? 'Chat options' : name}
        accessibilityHint={onDelete ? `${name}. Opens conversation actions.` : undefined}
        disabled={!onDelete}
        onPress={() => setOpen(true)}
        style={{ justifyContent: 'center', minHeight: 44, flexShrink: 1 }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <Text variant="headline" numberOfLines={1} style={{ flexShrink: 1 }}>
            {name}
          </Text>
          {onDelete && <ChevronDown size={12} color={t.muted} />}
        </View>
        <ChatSubtitle {...title} />
      </Pressable>
      {changes && <ChangesButton label={changes} onPress={onChanges} />}
      {open && (
        <Sheet title="Chat options" onClose={() => setOpen(false)}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Delete chat"
            onPress={async () => {
              await onDelete?.();
              setOpen(false);
            }}
            style={({ pressed }) => ({
              minHeight: 52,
              paddingHorizontal: GUTTER,
              flexDirection: 'row',
              alignItems: 'center',
              gap: space.md,
              opacity: pressed ? 0.6 : 1,
            })}
          >
            <Trash2 size={20} color={t.danger} />
            <Text color="danger">Delete chat</Text>
          </Pressable>
        </Sheet>
      )}
    </View>
  );
}

/** The worktree's line counts beside the title; opens what changed. */
function ChangesButton({ label, onPress }: { label: string; onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable
      testID="chat-changes"
      accessibilityRole="button"
      accessibilityLabel={`Changes ${label}`}
      onPress={onPress}
      hitSlop={{ top: 9, bottom: 9, left: 4, right: 8 }}
      style={({ pressed }) => ({
        height: 26,
        justifyContent: 'center',
        paddingHorizontal: space.sm,
        borderRadius: radius.pill,
        backgroundColor: t.fill,
        opacity: pressed ? 0.6 : 1,
      })}
    >
      <Text variant="label" color="secondary" numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

function HeaderAction({
  label,
  icon: Icon,
  testID,
  count = 0,
  onPress,
}: {
  label: string;
  icon: LucideIcon;
  testID: string;
  count?: number;
  onPress: () => void;
}) {
  const t = useTheme();
  return (
    <IconButton
      testID={testID}
      icon={Icon}
      label={label}
      tone="plain"
      size={44}
      accessibilityHint={count ? `${count} items need you` : undefined}
      onPress={() => {
        Keyboard.dismiss();
        onPress();
      }}
    >
      {count > 0 && (
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            left: 4,
            bottom: 3,
            minWidth: 18,
            minHeight: 18,
            paddingHorizontal: 3,
            borderRadius: 10,
            backgroundColor: t.attentionSolid,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Text variant="label" maxFontSizeMultiplier={1.2} style={{ color: '#FFFFFF' }}>
            {count > 99 ? '99+' : count}
          </Text>
        </View>
      )}
    </IconButton>
  );
}

function ConversationActions({
  onNewChat,
  onCustomize,
  onQueue,
}: {
  onNewChat?: () => void;
  onCustomize?: () => void;
  onQueue: () => void;
}) {
  const count = needsYouCount(useOverview().data);
  return (
    <View style={{ flexDirection: 'row' }}>
      {onNewChat && (
        <HeaderAction label="New chat" icon={SquarePen} testID="new-chat" onPress={onNewChat} />
      )}
      {onCustomize && (
        <HeaderAction
          label="Customize"
          icon={SlidersHorizontal}
          testID="bot-customize"
          onPress={onCustomize}
        />
      )}
      <HeaderAction
        label="Queue"
        icon={Inbox}
        testID="queue-open"
        count={count}
        onPress={onQueue}
      />
    </View>
  );
}

/** The chat's change count, asked for on focus and when a turn ends; never on a timer. */
function useChangeCount(chatId: string | undefined, activity: MobileActivity | undefined) {
  const [turns, setTurns] = useState({ activity, ended: 0 });
  const counted = countTurnEnd(turns, activity);
  if (counted !== turns) setTurns(counted);
  const enabled = useIsFocused();
  return changeCount(
    useChatChanges(chatId, { summaryOnly: true, enabled, revision: turns.ended }).data,
  );
}

/** A conversation inside any tab; its Queue button switches to the Queue tab. */
export function useChatHeader(
  title: TitleInfo,
  onDelete: (() => Promise<void>) | null,
  /** Only for the bot's chat. Keep it the same function between renders. */
  onCustomize?: () => void,
) {
  const navigation = useRootNavigation();
  const t = useTheme();
  const count = needsYouCount(useOverview().data);
  const route = useRoute<RouteProp<RootRoutes, 'Chat'>>();
  const chatId = route.params?.id;
  // The bot's chat never ends, so it leads to no other.
  const hasChat = !!chatId && !title.bot;
  const changes = useChangeCount(chatId, title.activity);
  const [store] = useState(createTitleStore);
  const deleteRef = useRef(onDelete);
  deleteRef.current = onDelete;
  const canDelete = !!onDelete;
  const { name, kind, project, activity, elapsed, isWaiting, bot } = title;
  const { look, mood, hops } = bot ?? {};
  useLayoutEffect(() => {
    store.set({ name, kind, project, activity, elapsed, isWaiting, bot, changes });
  }, [store, name, kind, project, activity, elapsed, isWaiting, look, mood, hops, changes]);
  useLayoutEffect(() => {
    navigation.setOptions({ title: name });
  }, [navigation, name]);
  useLayoutEffect(() => {
    const newChat = () => {
      Keyboard.dismiss();
      const state = navigation.getState();
      if (state.routes[state.index].key === route.key)
        navigation.dispatch(StackActions.push('Chat'));
    };
    const queue = () => {
      Keyboard.dismiss();
      navigation.navigate('QueueTab', { screen: 'Queue', pop: true });
    };
    const openChanges = () => {
      Keyboard.dismiss();
      if (chatId) navigation.push('Changes', { chatId });
    };
    const actions = () => (
      <ConversationActions
        onNewChat={hasChat ? newChat : undefined}
        onCustomize={onCustomize}
        onQueue={queue}
      />
    );
    const options: NativeStackNavigationOptions = {
      headerTitle: () => (
        <ChatTitle
          store={store}
          onChanges={openChanges}
          onDelete={canDelete ? () => deleteRef.current?.() : undefined}
        />
      ),
      headerRight: actions,
      ...(Platform.OS === 'ios' && {
        unstable_headerRightItems: () => [
          {
            type: 'button',
            label: 'Queue',
            accessibilityLabel: 'Queue',
            accessibilityHint: count ? `${count} items need you` : undefined,
            icon: { type: 'sfSymbol', name: 'tray' },
            width: 44,
            hidesSharedBackground: true,
            tintColor: t.text,
            badge: count
              ? { value: count, style: { backgroundColor: t.attentionSolid, color: '#FFFFFF' } }
              : undefined,
            onPress: queue,
          },
          ...(hasChat
            ? [
                {
                  type: 'button',
                  label: 'New chat',
                  accessibilityLabel: 'New chat',
                  icon: { type: 'sfSymbol', name: 'square.and.pencil' },
                  width: 44,
                  hidesSharedBackground: true,
                  tintColor: t.text,
                  onPress: newChat,
                } satisfies NativeStackHeaderItem,
              ]
            : []),
          ...(onCustomize
            ? [
                {
                  type: 'button',
                  label: 'Customize',
                  accessibilityLabel: 'Customize',
                  icon: { type: 'sfSymbol', name: 'slider.horizontal.3' },
                  width: 44,
                  hidesSharedBackground: true,
                  tintColor: t.text,
                  onPress: () => {
                    Keyboard.dismiss();
                    onCustomize();
                  },
                } satisfies NativeStackHeaderItem,
              ]
            : []),
        ],
      }),
    };
    navigation.setOptions(options);
  }, [
    navigation,
    route.key,
    store,
    canDelete,
    chatId,
    hasChat,
    onCustomize,
    count,
    t.text,
    t.attentionSolid,
  ]);
}

/** One tab per conversation in the chat. A filled dot marks a running one, a ring one parked on
 *  background work; the dots stay still because the header already pulses for this chat. */
export function SubChatTabs({
  data,
  onChange,
}: {
  data: MobileChatDetail;
  onChange: (id: string) => void;
}) {
  const t = useTheme();
  if (data.subChats.length < 2) return null;
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      accessibilityRole="tablist"
      style={{ flexGrow: 0 }}
      contentContainerStyle={{ gap: 6, paddingHorizontal: GUTTER, paddingVertical: space.sm }}
    >
      {data.subChats.map((sub) => {
        const selected = sub.id === data.subChatId;
        return (
          <Pressable
            key={sub.id}
            accessibilityRole="tab"
            accessibilityLabel={sub.name || 'Conversation'}
            accessibilityState={{ selected }}
            aria-selected={selected}
            onPress={() => onChange(sub.id)}
            style={({ pressed }) => ({
              height: 32,
              maxWidth: 220,
              paddingHorizontal: space.md,
              borderRadius: radius.pill,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 7,
              backgroundColor: selected ? t.text : t.fill,
              opacity: pressed ? 0.75 : 1,
            })}
          >
            {sub.activity !== 'idle' && (
              <View
                accessibilityLabel={sub.activity === 'running' ? 'Running' : 'Background'}
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: 4,
                  borderWidth: 1.5,
                  borderColor: sub.activity === 'running' ? t.accent : t.secondary,
                  backgroundColor: sub.activity === 'running' ? t.accent : 'transparent',
                }}
              />
            )}
            <Text
              variant="secondary"
              numberOfLines={1}
              style={{
                flexShrink: 1,
                fontWeight: '600',
                color: selected ? t.background : t.secondary,
              }}
            >
              {sub.name || 'Conversation'}
            </Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}
