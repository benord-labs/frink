import { Pressable, View } from 'react-native';
import { ChevronDown, ChevronRight, Plus } from 'lucide-react-native';
import { Text } from '../../ui/text';
import { space, useTheme } from '../../ui/theme';
import type { ChatSection } from './chat-sections';

/** A project's name, which opens and closes it, and a button for a new chat in it. */
export function ProjectHeader({
  section,
  collapsed,
  emptyNote,
  onToggle,
  onCreate,
  ready,
}: {
  section: ChatSection;
  collapsed: boolean;
  /** Stands under an open project without chats, once it is known to have none. */
  emptyNote?: string;
  onToggle: () => void;
  onCreate?: () => void;
  ready: boolean;
}) {
  const t = useTheme();
  const Chevron = collapsed ? ChevronRight : ChevronDown;
  return (
    <>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          paddingHorizontal: 10,
          paddingTop: space.sm,
          gap: space.sm,
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${section.title}, project`}
          accessibilityState={{ expanded: !collapsed }}
          aria-expanded={!collapsed}
          onPress={onToggle}
          style={{
            flex: 1,
            minHeight: 44,
            flexDirection: 'row',
            alignItems: 'center',
            gap: space.sm,
          }}
        >
          <Text variant="secondary" style={{ flexShrink: 1, fontWeight: '600' }}>
            {section.title}
          </Text>
          <Chevron size={15} color={t.muted} />
        </Pressable>
        {onCreate && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`New chat in ${section.title}`}
            accessibilityState={{ disabled: !ready }}
            onPress={onCreate}
            disabled={!ready}
            style={({ pressed }) => ({
              width: 44,
              height: 44,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: pressed ? t.pressed : 'transparent',
              opacity: ready ? 1 : 0.4,
            })}
          >
            <Plus size={18} color={t.muted} />
          </Pressable>
        )}
      </View>
      {!collapsed && !section.data.length && emptyNote && (
        <Text
          variant="secondary"
          color="muted"
          style={{ paddingHorizontal: 10, paddingBottom: space.sm }}
        >
          {emptyNote}
        </Text>
      )}
    </>
  );
}
