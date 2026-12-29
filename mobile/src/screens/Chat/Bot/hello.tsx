import { Pressable, View } from 'react-native';
import { Clock, Eye, Plane } from 'lucide-react-native';
import { BotCharacter } from '../../../ui/BotCharacter';
import { Text } from '../../../ui/text';
import { radius, useTheme } from '../../../ui/theme';
import type { BotChat } from './use-bot-chat';

/** The desktop's own: each needs nothing but the browser. */
const SUGGESTIONS = [
  { Icon: Plane, text: 'Find me a cheap flight' },
  { Icon: Clock, text: 'Every morning at 8, tell me the news' },
  { Icon: Eye, text: 'Tell me when a page changes' },
];

/** The empty chat. */
export function BotHello({ bot, onSay }: { bot: BotChat; onSay: (text: string) => void }) {
  const t = useTheme();
  return (
    <View style={{ alignItems: 'center', paddingTop: 72, paddingBottom: 24 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Say hi to ${bot.look.name}`}
        onPress={bot.poke}
      >
        <BotCharacter look={bot.look} mood={bot.mood} size={136} hops={bot.hops} />
      </Pressable>
      <Text
        variant="largeTitle"
        accessibilityRole="header"
        style={{ marginTop: 18, textAlign: 'center' }}
      >
        Hi, I’m {bot.look.name}.
      </Text>
      <Text color="muted" style={{ marginTop: 4, marginBottom: 24, textAlign: 'center' }}>
        What can I take off your hands?
      </Text>
      <View style={{ alignItems: 'center', gap: 8 }}>
        {SUGGESTIONS.map(({ Icon, text }) => (
          <Pressable
            key={text}
            accessibilityRole="button"
            onPress={() => onSay(text)}
            style={({ pressed }) => ({
              minHeight: 46,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 10,
              paddingLeft: 15,
              paddingRight: 19,
              paddingVertical: 8,
              borderRadius: radius.xl + 1,
              backgroundColor: t.fill,
              opacity: pressed ? 0.7 : 1,
            })}
          >
            <Icon size={18} color={t.muted} strokeWidth={1.75} />
            <Text variant="row" style={{ flexShrink: 1, fontWeight: '400' }}>
              {text}
            </Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}
