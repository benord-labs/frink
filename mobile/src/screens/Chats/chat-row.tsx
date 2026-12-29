import { memo } from 'react';
import { Pressable, useWindowDimensions, View } from 'react-native';
import { Map as MapIcon, Trash2 } from 'lucide-react-native';
import type { MobileChatSummary } from '@frink/shared/types/remote/mobile';
import { shortAge } from '../../lib/status';
import { SwipeAction } from '../../ui/swipe-action';
import { Text } from '../../ui/text';
import { radius, toneColors, useTheme } from '../../ui/theme';
import type { ChatStatus } from './chat-status';

/** The state's dot, or the plan's icon. */
function Mark({ mark, color }: { mark: ChatStatus['mark']; color: string }) {
  if (mark === 'plan') return <MapIcon size={14} color={color} strokeWidth={2.2} />;
  if (mark !== 'dot') return null;
  return <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: color }} />;
}

/** The chat's project, then its state in that state's colour, or a quiet age when it has none. */
function Trailing({ chat, status }: { chat: MobileChatSummary; status: ChatStatus | null }) {
  const t = useTheme();
  const place = [chat.projectName, chat.kind === 'flow' && 'Flow'].filter(Boolean).join(' · ');
  if (!status)
    return (
      <Text variant="secondary" color="muted">
        {[place, shortAge(chat.lastActiveAt)].filter(Boolean).join(' · ')}
      </Text>
    );
  const color = status.tone === 'neutral' ? t.muted : toneColors(t, status.tone).fg;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      {!!place && (
        <Text variant="secondary" color="muted" numberOfLines={1} style={{ flexShrink: 1 }}>
          {`${place} ·`}
        </Text>
      )}
      <Mark mark={status.mark} color={color} />
      <Text variant="secondary" style={{ color }}>
        {status.word}
      </Text>
    </View>
  );
}

export const ChatRow = memo(function ChatRow({
  chat,
  status,
  onOpen,
  onDelete,
}: {
  chat: MobileChatSummary;
  status: ChatStatus | null;
  onOpen: (chat: MobileChatSummary) => void;
  onDelete: (chat: MobileChatSummary) => void;
}) {
  const t = useTheme();
  const { fontScale } = useWindowDimensions();
  const title = chat.name || 'Untitled chat';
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
        <Text variant="row" numberOfLines={fontScale > 1.2 ? undefined : 2}>
          {title}
        </Text>
        <Trailing chat={chat} status={status} />
      </Pressable>
    </SwipeAction>
  );
});
