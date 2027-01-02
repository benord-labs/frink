import { WebView } from 'react-native-webview';
import { radius } from '../../../ui/theme';
import { closedPage, type OptionPictureProps, pictureFrame } from './frame';

/** What a choice would look like, as the agent drew it. */
export function OptionPicture({ html, dark }: OptionPictureProps) {
  return (
    <WebView
      {...closedPage(html)}
      scrollEnabled={false}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      containerStyle={[pictureFrame(dark), { borderRadius: radius.md }]}
      style={{ backgroundColor: 'transparent' }}
    />
  );
}
