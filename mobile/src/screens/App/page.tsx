import { useEffect, useRef, useState } from 'react';
import { Linking, View } from 'react-native';
import { WebView } from 'react-native-webview';
import type { ShouldStartLoadRequest } from 'react-native-webview/lib/WebViewTypes';
import { keepFormsInside } from '@frink/shared/lib/mobile-app-link/forms';
import type { MobileApp } from '@frink/shared/types/remote/mobile-app';
import { useAppServer } from '../../lib/apps/use-app-server';
import { servedAt, whereTo } from '../../lib/apps/where-to';
import { confirmAction } from '../../ui/confirm';
import { tell } from '../../ui/tell';
import { useTheme } from '../../ui/theme';
import { Opening, ProblemBar, ProblemState } from './states';

export type PageControls = { canGoBack: boolean; back: () => void; reload: () => void };

/** Another site, or another app such as email, opens outside this one, once the person says so. */
async function openOutside(url: string) {
  const { protocol, host } = new URL(url);
  const isSite = protocol === 'http:' || protocol === 'https:';
  const title = isSite ? 'Open in your browser?' : 'Open another app?';
  if (!(await confirmAction(title, isSite ? host : url, 'Open'))) return;
  await Linking.openURL(url).catch(() => tell('Couldn’t open that link', url));
}

/** The real app, in a web view. */
export default function AppPage({
  app,
  store,
  onControls,
}: {
  app: MobileApp;
  /** Where on this phone its cookies and saved data are. */
  store: string;
  onControls: (controls: PageControls) => void;
}) {
  const t = useTheme();
  const web = useRef<WebView>(null);
  const [canGoBack, setCanGoBack] = useState(false);
  const [shown, setShown] = useState(false);
  const { url, problem } = useAppServer(app);
  useEffect(() => {
    onControls({
      canGoBack,
      back: () => web.current?.goBack(),
      reload: () => web.current?.reload(),
    });
  }, [canGoBack, onControls]);
  if (!url) return problem ? <ProblemState app={app} problem={problem} /> : <Opening app={app} />;
  const { origin } = new URL(url);
  const allow = (load: ShouldStartLoadRequest) => {
    const place = whereTo(load, origin);
    const isLink = place === 'outside' && load.navigationType !== 'formsubmit';
    const served = isLink && servedAt(load.url, app.origin, origin);
    if (served) web.current?.injectJavaScript(`location.href=${JSON.stringify(served)};true`);
    else if (place === 'outside') void openOutside(load.url);
    if (place === 'again') tell('Not sent again', 'This page came from a form you already sent.');
    return place === 'here';
  };
  return (
    <View style={{ flex: 1 }}>
      {shown && problem && <ProblemBar app={app} problem={problem} />}
      <WebView
        ref={web}
        testID="app-page"
        source={{ uri: url }}
        dataStoreId={store}
        originWhitelist={['*']}
        onShouldStartLoadWithRequest={allow}
        onNavigationStateChange={(state) => setCanGoBack(state.canGoBack)}
        injectedJavaScriptBeforeContentLoaded={keepFormsInside(app.origin, origin)}
        // Once the page is there, not once its last photo is.
        injectedJavaScript="window.ReactNativeWebView.postMessage('');true"
        onMessage={() => setShown(true)}
        onLoad={() => setShown(true)}
        onContentProcessDidTerminate={() => web.current?.reload()}
        // Its own covers would hide a page that stays when a reload gets no answer.
        renderLoading={() => <View />}
        renderError={() => <View />}
        allowsBackForwardNavigationGestures
        allowsInlineMediaPlayback
        webviewDebuggingEnabled={__DEV__}
        style={{ flex: 1, backgroundColor: t.background }}
      />
      {!shown && (
        <View style={{ position: 'absolute', inset: 0, backgroundColor: t.background }}>
          {problem ? (
            <ProblemState app={app} problem={problem} onRetry={() => web.current?.reload()} />
          ) : (
            <Opening app={app} />
          )}
        </View>
      )}
    </View>
  );
}
