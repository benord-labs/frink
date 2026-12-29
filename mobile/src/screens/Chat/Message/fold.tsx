import type { ReactNode } from 'react';
import { useWindowDimensions, type TextStyle } from 'react-native';
import { type as ramp } from '../../../ui/theme';
import { Fold } from '../Decision/fold';
import { foldAtLines } from '../Decision/fold-state';

/** The user's own long message, folded to its first lines until they ask for the rest. */
export function OwnFold({
  variant = 'body',
  linkStyle,
  children,
}: {
  /** What the words inside are set in, so the cut falls between two lines. */
  variant?: 'body' | 'row';
  linkStyle?: TextStyle;
  children: ReactNode;
}) {
  const { fontScale } = useWindowDimensions();
  return (
    <Fold {...foldAtLines(ramp[variant].lineHeight, fontScale)} linkStyle={linkStyle}>
      {children}
    </Fold>
  );
}
