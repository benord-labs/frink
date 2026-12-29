import { Pressable, View } from 'react-native';
import { BotCharacter } from '../../../ui/BotCharacter';
import { Text } from '../../../ui/text';
import type { BotChat } from './use-bot-chat';
import { MOOD_WORDS } from './words';

export type BotTitleInfo = Pick<BotChat, 'look' | 'mood' | 'hops' | 'poke'>;

const HINTS: Partial<Record<BotTitleInfo['mood'], string>> = {
  asleep: 'Wakes it up',
  needs_you: 'Shows what it needs',
};

/** The bot's face, its name and how it is doing, in place of a chat's title and its options: this
 * chat has no end, so there is nothing to delete. */
export function BotTitle({ look, mood, hops, poke }: BotTitleInfo) {
  return (
    <Pressable
      testID="bot-title"
      accessibilityRole="button"
      accessibilityLabel={`${look.name}, ${MOOD_WORDS[mood]}`}
      accessibilityHint={HINTS[mood]}
      onPress={poke}
      style={{ minHeight: 44, maxWidth: 230, flexDirection: 'row', alignItems: 'center', gap: 9 }}
    >
      {/* Room for a hat, which reaches above the face. */}
      <View style={{ paddingTop: 7 }}>
        <BotCharacter look={look} mood={mood} size={32} hops={hops} />
      </View>
      <View style={{ flexShrink: 1 }}>
        <Text variant="headline" numberOfLines={1}>
          {look.name}
        </Text>
        <Text
          variant="label"
          color={mood === 'needs_you' ? 'attention' : 'muted'}
          style={{ fontWeight: '500' }}
        >
          {MOOD_WORDS[mood]}
        </Text>
      </View>
    </Pressable>
  );
}
