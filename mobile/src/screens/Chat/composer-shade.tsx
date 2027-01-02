import { View } from 'react-native';
import { backgroundImage } from '../../ui/material';
import { useTheme } from '../../ui/theme';
import { shadeFrame } from './shade-frame';

/** Fades the chat out behind the message box, whose Mode and Auto buttons have no glass of their
 * own: without it the chat's words run through theirs. */
export function ComposerShade({ height }: { height: number }) {
  const shade = shadeFrame(height, useTheme().background);
  return (
    <View
      pointerEvents="none"
      style={{
        position: 'absolute',
        left: 0,
        right: 0,
        bottom: 0,
        height: shade.height,
        ...backgroundImage(shade.fade),
      }}
    />
  );
}
