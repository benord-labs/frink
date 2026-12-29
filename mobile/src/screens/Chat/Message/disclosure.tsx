import { useState, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { ChevronDown, ChevronRight } from 'lucide-react-native';
import { Text } from '../../../ui/text';
import { space, useTheme } from '../../../ui/theme';

/** One quiet line that opens to what it stands for. */
export function Disclosure({
  label,
  color = 'muted',
  glyph,
  children,
}: {
  label: string;
  color?: 'muted' | 'accent' | 'danger';
  glyph?: ReactNode;
  /** Absent when there is nothing to open. */
  children?: ReactNode;
}) {
  const t = useTheme();
  const [open, setOpen] = useState(false);
  const Chevron = open ? ChevronDown : ChevronRight;
  const canOpen = !!children;
  return (
    <View style={{ gap: 2 }}>
      <Pressable
        accessibilityRole={canOpen ? 'button' : 'text'}
        accessibilityLabel={label}
        accessibilityState={canOpen ? { expanded: open } : undefined}
        aria-expanded={canOpen ? open : undefined}
        disabled={!canOpen}
        onPress={() => setOpen((value) => !value)}
        hitSlop={{ top: 6, bottom: 6 }}
        style={({ pressed }) => ({
          alignSelf: 'flex-start',
          flexDirection: 'row',
          alignItems: 'center',
          gap: space.sm,
          minHeight: 32,
          maxWidth: '100%',
          opacity: pressed ? 0.6 : 1,
        })}
      >
        {glyph}
        <Text variant="secondary" color={color} style={{ flexShrink: 1, fontWeight: '500' }}>
          {label}
        </Text>
        {canOpen && <Chevron size={15} color={t.muted} strokeWidth={2} />}
      </Pressable>
      {open && children}
    </View>
  );
}
