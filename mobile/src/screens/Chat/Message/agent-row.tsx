import { Keyboard, Pressable, View } from 'react-native';
import { ChevronRight } from 'lucide-react-native';
import type { MobileAgent } from '@frink/shared/types/remote/mobile-agent';
import { agentStatus } from '../../../lib/status';
import { useRootNavigation } from '../../../navigation/routes';
import { StatusGlyph } from '../../../ui/glyphs';
import { Text } from '../../../ui/text';
import { radius, space, useTheme } from '../../../ui/theme';
import { newsLine } from './parts';

/** Opens a sub-agent's chat on top of this one, so Back comes back here. */
function useOpenAgent({ chatId, subChatId }: MobileAgent) {
  const navigation = useRootNavigation();
  return () => {
    // A second tap while the first one's screen slides in would open it twice.
    if (!navigation.isFocused()) return;
    Keyboard.dismiss();
    navigation.push('Chat', { id: chatId, subChatId, isSubAgent: true });
  };
}

function AgentCard({ agent }: { agent: MobileAgent }) {
  const t = useTheme();
  const open = useOpenAgent(agent);
  const { word, ...status } = agentStatus(agent.state);
  const asked = `Asked ${agent.provider}`;
  return (
    <Pressable
      testID={`agent-${agent.chatId}`}
      accessibilityRole="button"
      accessibilityLabel={`${asked}: ${agent.title}, ${word}`}
      accessibilityHint="Opens its chat"
      onPress={open}
      style={({ pressed }) => ({
        alignSelf: 'stretch',
        minHeight: 56,
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        paddingHorizontal: 14,
        paddingVertical: 10,
        borderRadius: radius.lg,
        borderWidth: 1,
        borderColor: t.border,
        backgroundColor: pressed ? t.pressed : t.fill,
      })}
    >
      <StatusGlyph {...status} size={18} />
      <View style={{ flex: 1, gap: 1 }}>
        <Text variant="secondary" color="muted" numberOfLines={1}>
          {asked}
        </Text>
        <Text variant="row" numberOfLines={2}>
          {agent.title}
        </Text>
      </View>
      <Text variant="secondary" color={status.tone === 'quiet' ? 'muted' : status.tone}>
        {word}
      </Text>
      <ChevronRight size={16} color={t.muted} strokeWidth={2} />
    </Pressable>
  );
}

function AgentNews({ agent }: { agent: MobileAgent }) {
  const open = useOpenAgent(agent);
  const line = newsLine(agent);
  const { glyph, tone } = agentStatus(agent.state);
  return (
    <Pressable
      testID={`agent-news-${agent.chatId}`}
      accessibilityRole="button"
      accessibilityLabel={line}
      accessibilityHint="Opens its chat"
      onPress={open}
      hitSlop={{ top: 6, bottom: 6 }}
      style={({ pressed }) => ({
        alignSelf: 'flex-start',
        minHeight: 32,
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.sm,
        opacity: pressed ? 0.6 : 1,
      })}
    >
      <StatusGlyph glyph={glyph} tone={tone} size={15} />
      <Text variant="secondary" color="muted" numberOfLines={2} style={{ flexShrink: 1 }}>
        {line}
      </Text>
    </Pressable>
  );
}

/** A sub-agent this chat asked, as it stands now, or the small line that says it ended. */
export function AgentRow({ agent }: { agent: MobileAgent }) {
  return agent.isNews ? <AgentNews agent={agent} /> : <AgentCard agent={agent} />;
}
