import { ActivityIndicator, View } from 'react-native';
import { CloudOff, MonitorX } from 'lucide-react-native';
import type { MobileApp } from '@frink/shared/types/remote/mobile-app';
import type { Problem } from '../../lib/apps/link';
import { Button } from '../../ui/button';
import { EmptyState } from '../../ui/list';
import { Text } from '../../ui/text';
import { GUTTER, space, useTheme } from '../../ui/theme';

function problemWords(app: Pick<MobileApp, 'name'>, { message }: Problem) {
  if (message === null)
    return {
      title: 'Can’t reach your computer',
      detail: `Check that it is awake and online with Frink open. If you just saved something in ${app.name}, check that it’s there.`,
    };
  return { title: message, detail: 'Check on it in Frink on your computer.' };
}

function Centred({ children }: { children: React.ReactNode }) {
  return <View style={{ flex: 1, justifyContent: 'center' }}>{children}</View>;
}

export function Opening({ app }: { app: Pick<MobileApp, 'name'> }) {
  return (
    <Centred>
      <View testID="app-opening" style={{ alignItems: 'center', gap: space.md }}>
        <ActivityIndicator />
        <Text variant="secondary" color="muted">{`Opening ${app.name}…`}</Text>
      </View>
    </Centred>
  );
}

/** In place of a page that never came. */
export function ProblemState({
  app,
  problem,
  onRetry,
}: {
  app: Pick<MobileApp, 'name'>;
  problem: Problem;
  onRetry?: () => void;
}) {
  const { title, detail } = problemWords(app, problem);
  return (
    <Centred>
      <EmptyState
        icon={problem.message === null ? CloudOff : MonitorX}
        title={title}
        detail={detail}
        action={onRetry && <Button onPress={onRetry}>Try again</Button>}
      />
    </Centred>
  );
}

/** Above a page that is still there but got no answer, until the app answers again. */
export function ProblemBar({ app, problem }: { app: Pick<MobileApp, 'name'>; problem: Problem }) {
  const t = useTheme();
  const { title, detail } = problemWords(app, problem);
  return (
    <View
      accessibilityLiveRegion="polite"
      style={{
        paddingHorizontal: GUTTER,
        paddingVertical: space.sm,
        backgroundColor: t.attentionSoft,
      }}
    >
      <Text variant="secondary">{title}</Text>
      <Text variant="secondary" color="muted">
        {detail}
      </Text>
    </View>
  );
}
