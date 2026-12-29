import { Image, Platform, Pressable, ScrollView, View } from 'react-native';
import { AppWindow } from 'lucide-react-native';
import type { MobileApp } from '@frink/shared/types/remote/mobile-app';
import AppServer from '../../../modules/app-server';
import { useResource } from '../../lib/connection';
import { useRootNavigation } from '../../navigation/routes';
import { Text } from '../../ui/text';
import { radius, space, useTheme } from '../../ui/theme';

/** An icon rarely changes, so one look an hour is plenty. */
const ICON_EVERY_MS = 60 * 60_000;
const ICON = 30;
const ICON_CORNER = 0.26;
/** A build made before the server was added can't open an app, so it shows none. */
export const CAN_OPEN = Platform.OS === 'web' || AppServer !== null;

/** The computer's apps, under the bot; nothing at all when there are none. */
export function AppsRow({ apps }: { apps: MobileApp[] }) {
  if (apps.length === 0) return null;
  return (
    <ScrollView
      testID="apps-row"
      horizontal
      showsHorizontalScrollIndicator={false}
      style={{ marginTop: space.md }}
      contentContainerStyle={{ gap: space.sm }}
    >
      {apps.map((app) => (
        <AppButton key={app.id} app={app} />
      ))}
    </ScrollView>
  );
}

function AppButton({ app }: { app: MobileApp }) {
  const t = useTheme();
  const root = useRootNavigation();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${app.name}, app${app.state === 'running' ? '' : ', not running'}`}
      onPress={() => root.navigate('App', { id: app.id })}
      style={({ pressed }) => ({
        minHeight: 48,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        paddingLeft: 9,
        paddingRight: 16,
        borderRadius: radius.lg,
        backgroundColor: pressed ? t.pressed : t.fill,
      })}
    >
      <AppIcon app={app} />
      <Text variant="row" numberOfLines={1}>
        {app.name}
      </Text>
    </Pressable>
  );
}

/** The app's own icon, or a plain window for one without. */
export function AppIcon({
  app,
  size = ICON,
}: {
  app: Pick<MobileApp, 'id' | 'hasIcon'>;
  size?: number;
}) {
  const t = useTheme();
  const icon = useResource(
    { type: 'appIcon', id: app.id },
    { enabled: app.hasIcon, interval: ICON_EVERY_MS },
  );
  const tile = { width: size, height: size, borderRadius: size * ICON_CORNER };
  if (icon.data?.image) return <Image source={{ uri: icon.data.image }} style={tile} />;
  return (
    <View
      style={{ ...tile, alignItems: 'center', justifyContent: 'center', backgroundColor: t.field }}
    >
      <AppWindow size={size * 0.57} color={t.muted} />
    </View>
  );
}
