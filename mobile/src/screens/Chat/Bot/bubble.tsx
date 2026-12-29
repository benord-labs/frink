import { isValidElement, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { BOT_INK } from '@frink/shared/lib/bot/character';
import type { BotProfile } from '@frink/shared/types/bot';
import { accentFill } from '../../../ui/BotCharacter/colour';
import { Text } from '../../../ui/text';
import { radius, useTheme } from '../../../ui/theme';

const BUBBLE = { paddingHorizontal: 15, paddingVertical: 9, borderRadius: 20 } as const;

/** Something the bot says. */
export function BotBubble({ children }: { children: ReactNode }) {
  const t = useTheme();
  return (
    <View style={{ ...BUBBLE, alignSelf: 'flex-start', maxWidth: '88%', backgroundColor: t.fill }}>
      {isValidElement(children) ? (
        children
      ) : (
        <Text variant="row" selectable style={{ fontWeight: '400' }}>
          {children}
        </Text>
      )}
    </View>
  );
}

/** Something the person says, in the bot's colour. */
export function OwnBubble({
  children,
  colour,
}: {
  children: string;
  colour: BotProfile['colour'];
}) {
  const t = useTheme();
  return (
    <View style={{ ...BUBBLE, maxWidth: '84%', backgroundColor: accentFill(colour, t.dark) }}>
      <Text variant="row" selectable style={{ fontWeight: '400', color: BOT_INK }}>
        {children}
      </Text>
    </View>
  );
}

/** One answer, given with a tap. `first` is the one most people give. */
export function BotChip({
  children,
  first = false,
  disabled = false,
  hint,
  onPress,
}: {
  children: string;
  first?: boolean;
  disabled?: boolean;
  hint?: string;
  onPress: () => void;
}) {
  const t = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityHint={hint}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 44,
        justifyContent: 'center',
        paddingHorizontal: 18,
        paddingVertical: 8,
        borderRadius: radius.pill,
        borderWidth: 1,
        borderColor: first ? 'transparent' : t.border,
        backgroundColor: first ? t.text : 'transparent',
        opacity: disabled ? 0.4 : pressed ? 0.7 : 1,
      })}
    >
      <Text variant="row" style={{ color: first ? t.background : t.text }}>
        {children}
      </Text>
    </Pressable>
  );
}
