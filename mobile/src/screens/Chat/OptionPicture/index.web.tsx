import { View } from 'react-native';
import { radius } from '../../../ui/theme';
import { closedFrame, type OptionPictureProps, pictureFrame } from './frame';

/** The web preview's own frame for a drawing. */
export function OptionPicture({ html, dark }: OptionPictureProps) {
  return (
    <View
      aria-hidden
      pointerEvents="none"
      style={[pictureFrame(dark), { borderRadius: radius.md }]}
    >
      <iframe
        title="Drawing of this choice"
        tabIndex={-1}
        {...closedFrame(html)}
        style={{ width: '100%', height: '100%', border: 0, colorScheme: 'light' }}
      />
    </View>
  );
}
