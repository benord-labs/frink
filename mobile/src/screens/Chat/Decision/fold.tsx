import { useState, type ReactNode } from 'react';
import { Pressable, ScrollView, View, type TextStyle } from 'react-native';
import { backgroundImage } from '../../../ui/material';
import { Text } from '../../../ui/text';
import { space } from '../../../ui/theme';
import { type FoldLimit, foldState } from './fold-state';

/** Cuts what is taller than `height` until the reader asks for the rest. It is measured, so nothing
 * is ever cut without a way to see it. */
export function Fold({
  height,
  slack,
  fade,
  linkStyle,
  children,
}: FoldLimit & {
  /** The card's own solid colour, to fade the cut-off lines into it. */
  fade?: string;
  linkStyle?: TextStyle;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [full, setFull] = useState<number>();
  const { isLong, isCut } = foldState(full, { height, slack }, open);
  return (
    <View style={{ gap: space.xs }}>
      <View style={{ maxHeight: isCut ? height : undefined, overflow: 'hidden' }}>
        {/* On iOS a height limit reaches text inside a plain view, which would then measure as short. */}
        <ScrollView
          scrollEnabled={false}
          keyboardShouldPersistTaps="handled"
          style={{ flexGrow: 0 }}
        >
          <View onLayout={(event) => setFull(event.nativeEvent.layout.height)}>{children}</View>
        </ScrollView>
        {fade && isLong && isCut && (
          <View
            pointerEvents="none"
            style={{
              position: 'absolute',
              left: 0,
              right: 0,
              bottom: 0,
              height: 64,
              ...backgroundImage(`linear-gradient(180deg, ${fade}00, ${fade})`),
            }}
          />
        )}
      </View>
      {isLong && (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          aria-expanded={open}
          onPress={() => setOpen(!open)}
          hitSlop={8}
        >
          <Text variant="secondary" color="accent" style={[{ fontWeight: '600' }, linkStyle]}>
            {open ? 'Show less' : 'Show more'}
          </Text>
        </Pressable>
      )}
    </View>
  );
}
