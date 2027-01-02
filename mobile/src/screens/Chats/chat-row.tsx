import { memo } from 'react';
import { Pressable, useWindowDimensions, View } from 'react-native';
import { Trash2 } from 'lucide-react-native';
import type { MobileChatSummary } from '@frink/shared/types/remote/mobile';
import { shortAge } from '../../lib/status';
import { SwipeAction } from '../../ui/swipe-action';
import { Text } from '../../ui/text';
import { radius, toneColors, useTheme } from '../../ui/theme';
import type { ChatStatus } from './chat-status';

/** Its state in that state's colour, or a quiet age when it has none. */
function State({ chat, status }: { chat: MobileChatSummary; status: ChatStatus | null }) {
  const t = useTheme();
  const { word, tone } = status ?? { word: shortAge(chat.lastActiveAt), tone: 'neutral' };
  return (
    <Text
      variant="secondary"
      style={{ color: tone === 'neutral' ? t.muted : toneColors(t, tone).fg, lineHeight: 21 }}
    >
      {word}
    </Text>
  );
}

/** Where the chat belongs, then what it asks or last said. */
function Says({ place, words, isAsked }: { place: string; words?: string; isAsked: boolean }) {
  const line = [place, words].filter(Boolean).join(' · ');
  const lines = useLines(isAsked ? 2 : 1);
  if (!line) return null;
  return (
    <Text variant="secondary" color={isAsked ? 'secondary' : 'muted'} numberOfLines={lines}>
      {line}
    </Text>
  );
}

/** Large text needs its lines, so nothing is cut above the usual sizes. */
function useLines(usual: number) {
  return useWindowDimensions().fontScale > 1.2 ? undefined : usual;
}

export const ChatRow = memo(function ChatRow({
  chat,
  status,
  asks,
  isUnderWaiting,
  showsProject,
  onOpen,
  onDelete,
}: {
  chat: MobileChatSummary;
  status: ChatStatus | null;
  /** What it waits for, in its own words. */
  asks?: string;
  /** The heading above it says that it waits, so its line ends in how long it has. */
  isUnderWaiting: boolean;
  /** Off where the list already groups by project. */
  showsProject: boolean;
  onOpen: (chat: MobileChatSummary) => void;
  onDelete: (chat: MobileChatSummary) => void;
}) {
  const t = useTheme();
  const titleLines = useLines(1);
  const title = chat.name || 'Untitled chat';
  const place = [showsProject && chat.projectName, chat.kind === 'flow' && 'Flow']
    .filter(Boolean)
    .join(' · ');
  return (
    <SwipeAction
      actions={[
        {
          label: 'Delete',
          icon: Trash2,
          fill: 'destructive',
          accessibilityLabel: `Delete ${title}`,
          onPress: () => onDelete(chat),
        },
      ]}
    >
      <Pressable
        accessibilityRole="button"
        testID={`chat-row-${chat.id}`}
        accessibilityLabel={[title, chat.kind === 'flow' && 'Flow', status?.spoken]
          .filter(Boolean)
          .join(', ')}
        onPress={() => onOpen(chat)}
        style={({ pressed }) => ({
          minHeight: 64,
          paddingHorizontal: 10,
          paddingVertical: 10,
          gap: 3,
          borderRadius: radius.md,
          backgroundColor: pressed ? t.pressed : 'transparent',
        })}
      >
        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Text variant="row" numberOfLines={titleLines} style={{ flex: 1 }}>
            {title}
          </Text>
          <State chat={chat} status={isUnderWaiting && asks ? null : status} />
        </View>
        <Says place={place} words={asks ?? chat.says} isAsked={!!asks} />
      </Pressable>
    </SwipeAction>
  );
});
