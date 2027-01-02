import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, View } from 'react-native';
import { SearchX, SquarePen } from 'lucide-react-native';
import { NO_CHATS } from '@frink/shared/lib/chat-status';
import type { MobileChatSummary } from '@frink/shared/types/remote/mobile';
import { useConnection, useResource } from '../../lib/connection';
import { readLastChat } from '../../lib/last-chat';
import { useOverview } from '../../lib/overview';
import { CHATS_PAGE } from '../../lib/resource/first-pages';
import { appStore } from '../../lib/storage';
import { useWindow } from '../../lib/use-window';
import { useRootNavigation } from '../../navigation/routes';
import { useScreenHeader } from '../../navigation/screen-header';
import { closeDeletedChat } from '../../navigation/after-chat-deletion';
import { Button, IconButton } from '../../ui/button';
import { EmptyState } from '../../ui/list';
import { ResourceStatus } from '../../ui/resource-status';
import { Segmented } from '../../ui/segmented';
import { Text } from '../../ui/text';
import { space, useTheme } from '../../ui/theme';
import { confirmChatDeletion } from '../Chat/confirm';
import { NOT_READY } from '../NewChat/new-chat-options';
import { AppsRow, CAN_OPEN } from './apps-row';
import { BotRow } from './bot-row';
import { ChatRow } from './chat-row';
import {
  type ChatSection,
  listSections,
  nameMatcher,
  shownAtFirst,
  WAITING_KEY,
} from './chat-sections';
import { chatSignals, chatStatus, waitRank } from './chat-status';
import { ProjectHeader } from './project-header';
import { tell } from '../../ui/tell';
import { useClosedProjects } from './use-closed-projects';
import { useDebounced } from './use-debounced';

const VIEWS = [
  { id: 'recent', label: 'Recent' },
  { id: 'projects', label: 'Projects' },
] as const;
const LIST_INSET = 12;
/** The most chats a computer lists at once. Projects needs them all to say which have none. */
const ALL_CHATS = 200;

/** On launch, reopen the conversation that was on screen, once, unless something else opened. */
function useReopenLastChat() {
  const navigation = useRootNavigation();
  const deviceId = useConnection().connection?.deviceId;
  useEffect(() => {
    if (!deviceId) return;
    let left = false;
    // Leaving the list before the saved chat is read means the user already chose where to go.
    const off = navigation.addListener('blur', () => (left = true));
    void readLastChat(appStore, deviceId).then((chat) => {
      off();
      if (chat && !left && navigation.isFocused()) navigation.navigate('Chat', chat);
    });
    return () => {
      left = true;
      off();
    };
    // Only the first mount reopens; later visits to the list stay on the list.
  }, []);
}

/** A new chat waits until the computer can run one. */
function NewChatButton({ ready }: { ready: boolean }) {
  const root = useRootNavigation();
  return (
    <IconButton
      icon={SquarePen}
      label="New chat"
      tone="plain"
      size={44}
      disabled={!ready}
      onPress={() => root.navigate('Chat', undefined)}
    />
  );
}

/** The Chats tab: one history query serves Recent, Projects and search. */
export function ChatsScreen() {
  const root = useRootNavigation();
  const ready = useOverview().data?.executionReady !== false;
  const [view, setView] = useState<'recent' | 'projects'>('recent');
  const { query, header } = useScreenHeader({ title: 'Chats', search: 'Search chats' });
  useReopenLastChat();
  useLayoutEffect(() => {
    const newChat = () => <NewChatButton ready={ready} />;
    root.setOptions({ headerLeft: newChat });
  }, [root, ready]);
  // The list is the screen's first child so the large title can collapse into the bar on scroll.
  return (
    <ChatList query={query} view={view} ready={ready}>
      <View style={{ marginHorizontal: -LIST_INSET }}>
        {header}
        <View style={{ paddingHorizontal: 15, paddingTop: space.sm }}>
          <Segmented items={VIEWS} value={view} onChange={setView} tabs />
        </View>
      </View>
    </ChatList>
  );
}

function ChatList({
  query,
  view,
  ready,
  children,
}: {
  query: string;
  view: 'recent' | 'projects';
  ready: boolean;
  children: ReactNode;
}) {
  const t = useTheme();
  const root = useRootNavigation();
  const { request } = useConnection();
  const search = useDebounced(query, 250);
  const page = useWindow(CHATS_PAGE);
  // Scroll events can outrun the render that loads the next page.
  const grown = useRef<unknown>(null);
  const [searched, setSearched] = useState(search);
  if (searched !== search) {
    setSearched(search);
    page.reset();
  }
  const byProject = view === 'projects';
  const limit = byProject ? ALL_CHATS : page.limit;
  const chats = useResource(
    { type: 'chats', limit, ...(search ? { query: search } : {}) },
    // The long list is a big answer, and the overview already brings what needs the person.
    { keep: true, ...(byProject && { interval: 10_000 }) },
  );
  const projects = useResource({ type: 'projects' }, { enabled: byProject, interval: 10_000 }).data;
  // An older computer says nothing of the bot, and its chat stays in the list.
  const overview = useOverview().data;
  const { bot, apps = [] } = overview ?? {};
  const signals = useMemo(() => chatSignals(overview), [overview]);
  const botChatId = bot?.chatId;
  const matches = nameMatcher(search);
  const showsBot = !!bot && matches(bot.profile.name);
  const shownApps = CAN_OPEN ? apps.filter((app) => matches(app.name)) : [];
  const sections = useMemo(
    () =>
      listSections(chats.data?.items, {
        byProject,
        botChatId,
        projects,
        search,
        waits: (chat) => waitRank(chat, signals),
      }),
    [chats.data, projects, byProject, botChatId, search, signals],
  );
  const { closed, toggle } = useClosedProjects();
  const [isAllWaiting, setIsAllWaiting] = useState(false);
  const rowsOf = ({ key, data }: ChatSection) =>
    key === WAITING_KEY && !isAllWaiting && !search
      ? data.slice(0, shownAtFirst(data.length))
      : data;
  // A search looks inside closed projects too.
  const isClosed = (key: string) => byProject && !search && closed.includes(key);
  // An empty project may still have chats older than the list goes.
  const emptyNote = chats.data?.hasMore ? 'No recent chats' : NO_CHATS;
  const { refresh } = chats;
  const open = useCallback(
    (chat: MobileChatSummary) => root.navigate('Chat', { id: chat.id }),
    [root],
  );
  const remove = useCallback(
    async (chat: MobileChatSummary) => {
      if (!(await confirmChatDeletion(chat.name || 'Untitled chat'))) return;
      try {
        await request({ type: 'deleteChat', chatId: chat.id });
        closeDeletedChat(root, chat.id);
        refresh();
      } catch (error) {
        tell('Couldn’t delete this chat', error instanceof Error ? error.message : '');
      }
    },
    [request, refresh, root],
  );

  return (
    <ScrollView
      testID="chat-list"
      style={{ flex: 1 }}
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={{ paddingHorizontal: LIST_INSET, paddingBottom: space.lg }}
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={chats.refreshing} onRefresh={chats.pull} />}
      scrollEventThrottle={100}
      onScroll={({ nativeEvent: { contentOffset, contentSize, layoutMeasurement } }) => {
        const nearEnd = contentOffset.y + layoutMeasurement.height * 1.6 >= contentSize.height;
        const grow = nearEnd && chats.data?.hasMore && !chats.stale && limit < ALL_CHATS;
        if (!grow || grown.current === chats.data) return;
        grown.current = chats.data;
        page.more();
      }}
    >
      {children}
      <ResourceStatus {...chats} />
      {showsBot && <BotRow bot={bot} />}
      <AppsRow apps={shownApps} />
      {sections.map((section) => (
        <View key={section.key}>
          {byProject ? (
            <ProjectHeader
              section={section}
              collapsed={isClosed(section.key)}
              emptyNote={chats.stale ? undefined : emptyNote}
              onToggle={() => {
                if (!search) toggle(section.key);
              }}
              onCreate={
                section.projectId
                  ? () => root.navigate('Chat', { projectId: section.projectId! })
                  : undefined
              }
              ready={ready}
            />
          ) : (
            <Text
              variant="secondary"
              color="muted"
              style={{ paddingHorizontal: 10, paddingTop: space.lg, paddingBottom: space.xs }}
            >
              {section.title}
            </Text>
          )}
          {!isClosed(section.key) &&
            rowsOf(section).map((chat) => (
              <ChatRow
                key={chat.id}
                chat={chat}
                status={chatStatus(chat, signals, !chats.error)}
                asks={signals.waiting.get(chat.id) ?? chat.waits}
                isUnderWaiting={section.key === WAITING_KEY}
                showsProject={!byProject}
                onOpen={open}
                onDelete={(chat) => void remove(chat)}
              />
            ))}
          {rowsOf(section).length < section.data.length && (
            <Button
              variant="plain"
              onPress={() => setIsAllWaiting(true)}
              style={{ alignSelf: 'flex-start', minHeight: 44, paddingHorizontal: 10 }}
            >
              {`Show ${section.data.length - rowsOf(section).length} more`}
            </Button>
          )}
        </View>
      ))}
      {!chats.data && !chats.error && <ActivityIndicator style={{ padding: 48 }} />}
      {chats.data &&
        sections.length === 0 &&
        !(search && (showsBot || shownApps.length > 0)) &&
        (search ? (
          <EmptyState
            icon={SearchX}
            title={`No chats match “${search}”`}
            detail="Try another chat or project name."
          />
        ) : (
          <EmptyState
            title={NO_CHATS}
            detail={
              ready ? 'Ask Frink to fix a bug, build a feature or look into a question.' : NOT_READY
            }
            action={
              <Button disabled={!ready} onPress={() => root.navigate('Chat', undefined)}>
                Start a chat
              </Button>
            }
          />
        ))}
      <View style={{ paddingTop: space.lg }}>
        {chats.stale && sections.length > 0 && (
          <ActivityIndicator accessibilityLabel="Loading more chats" color={t.muted} />
        )}
        {limit === ALL_CHATS && chats.data?.hasMore && (
          <Text
            variant="secondary"
            color="muted"
            style={{ textAlign: 'center' }}
          >{`Showing your latest ${limit} chats.\nSearch to find older ones.`}</Text>
        )}
      </View>
    </ScrollView>
  );
}
