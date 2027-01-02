import type { ViewStyle } from 'react-native';
import {
  FIT_PICTURE,
  fitPicture,
  pictureDocument,
} from '@frink/shared/lib/agent-questions/picture';

export type OptionPictureProps = { html: string; dark: boolean };

/** The light paper a drawing lies on, dimmer in dark mode. */
export function pictureFrame(dark: boolean) {
  return {
    // Not `flex: 0` with a width: a browser reads that as no width at all.
    flexGrow: 0,
    flexShrink: 0,
    flexBasis: '42%',
    height: 124,
    overflow: 'hidden',
    backgroundColor: dark ? '#d4d4d8' : '#f4f4f5',
  } satisfies ViewStyle;
}

/** What shuts a drawing in on the phone: its page may load nothing and go nowhere, and the one
 *  script is Frink's, to fit it in the frame. */
export function closedPage(html: string) {
  return {
    source: { html: pictureDocument(html) },
    injectedJavaScript: FIT_PICTURE,
    // On an iPhone the web view runs that script only when messages are listened for.
    onMessage: () => {},
    onShouldStartLoadWithRequest: ({ url }: { url: string }) => url === 'about:blank',
  };
}

type LoadedFrame = {
  currentTarget: { contentDocument: Parameters<typeof fitPicture>[0] | null };
};

/** The same for the web preview, closed as the desktop's is: a frame that runs no scripts. */
export function closedFrame(html: string) {
  return {
    sandbox: 'allow-same-origin',
    srcDoc: pictureDocument(html),
    onLoad: ({ currentTarget }: LoadedFrame) => {
      if (currentTarget.contentDocument) fitPicture(currentTarget.contentDocument);
    },
  };
}
