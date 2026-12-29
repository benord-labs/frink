import { Animated, Keyboard, Pressable, View } from 'react-native';
import { ChevronRight } from 'lucide-react-native';
import { subAgentNewsLine, subAgentStateLine } from '@frink/shared/lib/sub-agent-words';
import type { MobileAgent } from '@frink/shared/types/remote/mobile-agent';
import { useRootNavigation } from '../../../navigation/routes';
import { useLoop } from '../../../ui/glyphs';
import { Text } from '../../../ui/text';
import { radius, space, useTheme } from '../../../ui/theme';
import { ProviderMark } from './mention-icon';

/** As the bot's other cards look. */
const BOT_CARD = { maxWidth: 340, borderWidth: 0, borderRadius: 20 } as const;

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

const STATE_COLOR = new Map<string, 'attention' | 'danger'>([
  ['needs_permission', 'attention'],
  ['failed', 'danger'],
]);

/** How it stands now, breathing while it works, and why when it did not get to the end. */
function State({ state, line }: { state: MobileAgent['state']; line: string }) {
  const isWorking = state === 'working';
  const breath = useLoop(1_600, isWorking);
  const opacity = breath.interpolate({ inputRange: [0, 0.5, 1], outputRange: [1, 0.45, 1] });
  return (
    <Animated.View style={{ opacity: isWorking ? opacity : 1 }}>
      <Text variant="secondary" color={STATE_COLOR.get(state) ?? 'muted'} numberOfLines={3}>
        {line}
      </Text>
    </Animated.View>
  );
}

function AgentCard({ agent, inBot }: { agent: MobileAgent; inBot: boolean }) {
  const t = useTheme();
  const open = useOpenAgent(agent);
  const { state, title } = agent;
  const line = subAgentStateLine(state, agent.problem);
  const asked = `Asked ${agent.provider}`;
  return (
    <Pressable
      testID={`agent-${agent.chatId}`}
      accessibilityRole="button"
      accessibilityLabel={`${asked}: ${title}, ${line}`}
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
        ...(inBot && BOT_CARD),
      })}
    >
      <ProviderMark provider={agent.agent} size={18} />
      <View style={{ flex: 1, gap: 1 }}>
        <Text variant="secondary" color="muted" numberOfLines={2}>
          <Text variant="secondary" color="secondary" style={{ fontWeight: '600' }}>
            {asked}
          </Text>
          {`  ${title}`}
        </Text>
        <State state={state} line={line} />
      </View>
      <ChevronRight size={16} color={t.muted} strokeWidth={2} />
    </Pressable>
  );
}

function AgentNews({ agent }: { agent: MobileAgent }) {
  const open = useOpenAgent(agent);
  const line = subAgentNewsLine(agent.provider, agent.state, agent.title);
  return (
    <Pressable
      testID={`agent-news-${agent.chatId}`}
      accessibilityRole="button"
      accessibilityLabel={line}
      accessibilityHint="Opens its chat"
      onPress={open}
      hitSlop={{ top: 6, bottom: 6 }}
      style={({ pressed }) => ({
        alignSelf: 'center',
        minHeight: 32,
        justifyContent: 'center',
        paddingHorizontal: space.sm,
        opacity: pressed ? 0.6 : 1,
      })}
    >
      <Text variant="secondary" color="muted" style={{ textAlign: 'center' }}>
        {line}
      </Text>
    </Pressable>
  );
}

/** A sub-agent this chat asked, as it stands now, or the small line that says it ended. `inBot` draws
 * its card as the bot's own chat does. */
export function AgentRow({ agent, inBot = false }: { agent: MobileAgent; inBot?: boolean }) {
  return agent.isNews ? <AgentNews agent={agent} /> : <AgentCard agent={agent} inBot={inBot} />;
}
