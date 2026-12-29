import { useRoute, type RouteProp } from '@react-navigation/native';
import { lazy, Suspense, useCallback, useLayoutEffect, useState } from 'react';
import { View } from 'react-native';
import { ChevronLeft, RotateCw, X } from 'lucide-react-native';
import { storeFor } from '@frink/shared/lib/mobile-app-link/store';
import { useConnection } from '../../lib/connection';
import { useOverview } from '../../lib/overview';
import { useRootNavigation, type AppRoutes } from '../../navigation/routes';
import { IconButton } from '../../ui/button';
import { useTheme } from '../../ui/theme';
import type { PageControls } from './page';
import { Opening, ProblemState } from './states';

// Loaded when an app is first opened: a build made before the web view was added stops on import.
const AppPage = lazy(() => import('./page'));

/** The computer's app under this id, and where on this phone its pages keep what they save. */
function useApp(id: string) {
  const { connection } = useConnection();
  const app = useOverview().data?.apps?.find((each) => each.id === id);
  return { app, store: app && storeFor(connection?.deviceId ?? '', app) };
}

/** One of the computer's apps, over the whole screen. */
export function AppScreen() {
  const t = useTheme();
  const navigation = useRootNavigation();
  const { id } = useRoute<RouteProp<AppRoutes, 'App'>>().params;
  const { app, store } = useApp(id);
  const [controls, setControls] = useState<PageControls | null>(null);
  // Once open it stays, so an app that stops for a moment doesn't take what was typed with it.
  const [opened, setOpened] = useState(false);
  if (app?.state === 'running' && !opened) setOpened(true);
  const close = useCallback(
    () => (
      <IconButton
        icon={X}
        label="Close"
        tone="plain"
        size={44}
        onPress={() => navigation.goBack()}
      />
    ),
    [navigation],
  );
  const pageButtons = useCallback(
    () => controls && <PageButtons controls={controls} />,
    [controls],
  );
  useLayoutEffect(() => {
    navigation.setOptions({
      title: app?.name ?? '',
      headerLeft: close,
      headerRight: pageButtons,
    });
  }, [navigation, app?.name, close, pageButtons]);
  return (
    <View style={{ flex: 1, backgroundColor: t.background }}>
      {app && store && opened ? (
        <Suspense fallback={<Opening app={app} />}>
          {/* A web view keeps the store it began with, so another app under this id gets a new one. */}
          <AppPage key={store} app={app} store={store} onControls={setControls} />
        </Suspense>
      ) : (
        <Waiting app={app} />
      )}
    </View>
  );
}

function PageButtons({ controls }: { controls: PageControls }) {
  return (
    <View style={{ flexDirection: 'row' }}>
      {controls.canGoBack && (
        <IconButton
          icon={ChevronLeft}
          label="Back"
          tone="plain"
          size={44}
          onPress={controls.back}
        />
      )}
      <IconButton icon={RotateCw} label="Reload" tone="plain" size={44} onPress={controls.reload} />
    </View>
  );
}

/** An app that isn't running yet opens by itself once the computer says it is. */
function Waiting({ app }: { app: { name: string; state: string } | undefined }) {
  const name = app?.name ?? 'This app';
  if (app?.state === 'starting') return <Opening app={app} />;
  const message = app ? `${name} isn’t running` : 'This app isn’t on your computer anymore';
  return <ProblemState app={{ name }} problem={{ message }} />;
}
