import { Pressable, View } from 'react-native';
import { CloudOff, RefreshCw } from 'lucide-react-native';
import { lastReachedLine } from '../lib/status';
import { Text } from './text';
import { GUTTER, radius, space, useTheme } from './theme';

// No answer can be the computer's fault or this iPhone's; a server error names what failed.
function statusCopy(error: string, errorStatus?: number, reachedAt?: number) {
  if (errorStatus !== 0) return { title: 'Couldn’t refresh', detail: error };
  if (!reachedAt) return { title: 'Can’t reach your computer', detail: error };
  return {
    title: 'Can’t reach your computer',
    detail: `It may be asleep, closed or offline, or this iPhone may be offline. Check that both are online, and that the computer is awake with Frink open. ${lastReachedLine(reachedAt)}`,
  };
}

/** Offline / failed-refresh banner for the top of any screen. Renders nothing when healthy. */
export function ResourceStatus({
  error,
  errorStatus,
  reachedAt,
  refreshing,
  refresh,
}: {
  error?: string;
  errorStatus?: number;
  reachedAt?: number;
  refreshing?: boolean;
  refresh: () => void;
}) {
  const t = useTheme();
  if (!error) return null;
  const copy = statusCopy(error, errorStatus, reachedAt);
  return (
    <View
      accessibilityLiveRegion="polite"
      style={{
        marginHorizontal: GUTTER,
        marginTop: space.md,
        flexDirection: 'row',
        alignItems: 'center',
        gap: space.md,
        paddingLeft: space.lg,
        borderRadius: radius.lg,
        backgroundColor: t.attentionSoft,
      }}
    >
      <CloudOff size={20} color={t.attention} />
      <View style={{ flex: 1, gap: 2, paddingVertical: space.md }}>
        <Text variant="secondary" style={{ fontWeight: '600' }}>
          {copy.title}
        </Text>
        <Text variant="secondary" color="secondary">
          {copy.detail}
        </Text>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Try again"
        accessibilityState={{ disabled: refreshing }}
        disabled={refreshing}
        onPress={refresh}
        style={{ width: 48, height: 48, alignItems: 'center', justifyContent: 'center' }}
      >
        <RefreshCw size={19} color={t.text} />
      </Pressable>
    </View>
  );
}
