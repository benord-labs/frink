import { useEffect, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  Pressable,
  ScrollView,
  Share,
  useWindowDimensions,
  View,
} from 'react-native';
import { Share as ShareIcon, X } from 'lucide-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { MobileRequest } from '@frink/shared/types/remote/mobile';
import { useConnection } from '../../lib/connection';
import { keptPicture, loadPicture, type Picture as Loaded } from '../../lib/pictures';
import { IconButton } from '../../ui/button';
import { Text } from '../../ui/text';
import { radius, space, useTheme } from '../../ui/theme';
import { frameOf, type PictureFit } from './picture-frame';

/** What to draw: a picture on the computer, or a file on this phone. */
type PictureSource =
  | Extract<MobileRequest, { type: 'botPicture' | 'chatPicture' }>
  | { type: 'file'; uri: string };

/** The shape while it is on its way, and of one that cannot be measured. */
const USUAL_RATIO = 4 / 3;

const ratioOf = (uri: string) =>
  new Promise<number>((resolve) =>
    Image.getSize(
      uri,
      (width, height) => resolve(width && height ? width / height : USUAL_RATIO),
      () => resolve(USUAL_RATIO),
    ),
  );

/** The whole picture, over everything. Pinching zooms it on an iPhone. */
function FullPicture({ uri, label, onClose }: { uri: string; label: string; onClose: () => void }) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  // A browser may have no way to share; then there is nothing to say.
  const share = () => void Share.share({ url: uri }).catch(() => {});
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: '#000000' }}>
        <ScrollView maximumZoomScale={4} centerContent>
          <Pressable accessible={false} onPress={onClose}>
            <Image
              accessibilityLabel={label}
              source={{ uri }}
              resizeMode="contain"
              style={{ width, height }}
            />
          </Pressable>
        </ScrollView>
        <View
          style={{
            position: 'absolute',
            top: insets.top + space.sm,
            right: space.lg,
            flexDirection: 'row',
            gap: space.md,
          }}
        >
          <IconButton
            icon={ShareIcon}
            label="Share picture"
            size={44}
            tone="inverse"
            onPress={share}
          />
          <IconButton icon={X} label="Close picture" size={44} tone="inverse" onPress={onClose} />
        </View>
      </View>
    </Modal>
  );
}

function usePicture(source: PictureSource, eager: boolean) {
  const { connection, request } = useConnection();
  const deviceId = connection?.deviceId ?? '';
  const key = JSON.stringify([deviceId, source]);
  const [picture, setPicture] = useState<Loaded | null | undefined>(() => keptPicture(key));
  const [wanted, setWanted] = useState(eager || !!picture);
  useEffect(() => {
    if (!wanted) return;
    let left = false;
    loadPicture(key, deviceId, async () => {
      const uri = source.type === 'file' ? source.uri : (await request(source)).image;
      return uri ? { uri, ratio: await ratioOf(uri) } : null;
    }).then(
      (loaded) => !left && setPicture(loaded),
      // A chip to ask again, rather than a picture that never comes.
      () => !left && setWanted(false),
    );
    return () => {
      left = true;
    };
  }, [wanted, key]);
  return { picture, wanted, show: () => setWanted(true), fail: () => setPicture(null) };
}

/** A picture where it belongs, tapped to see all of it. It is far bigger than the words beside it,
 * so unless `eager` it is only fetched when asked for. */
export function Picture({
  source,
  label,
  openLabel = 'Open the picture',
  caption,
  fit = 'alone',
  eager,
  renderChip,
  missing,
}: {
  source: PictureSource;
  label: string;
  /** What its button is called. */
  openLabel?: string;
  /** The words under it, once it shows. */
  caption?: string;
  fit?: PictureFit;
  eager: boolean;
  /** Stands here until it is asked for. */
  renderChip: (show: () => void) => ReactNode;
  /** Stands here when there is no picture to be had. */
  missing: ReactNode;
}) {
  const t = useTheme();
  const { picture, wanted, show, fail } = usePicture(source, eager);
  const [full, setFull] = useState(false);
  if (picture === null) return missing;
  if (!wanted) return renderChip(show);
  const { frame, inner } = frameOf(picture?.ratio ?? USUAL_RATIO, fit);
  return (
    <View style={{ gap: 6, width: fit === 'card' ? '100%' : undefined }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={openLabel}
        accessibilityValue={{ text: label }}
        disabled={!picture}
        onPress={() => setFull(true)}
        style={({ pressed }) => ({
          ...frame,
          borderRadius: fit === 'card' ? 0 : fit === 'tile' ? radius.md : radius.lg,
          overflow: 'hidden',
          // A white page would have no edge on a white chat.
          borderWidth: fit === 'card' ? 0 : 1,
          borderColor: t.border,
          backgroundColor: t.fill,
          opacity: pressed ? 0.85 : 1,
        })}
      >
        <View style={[inner, { alignItems: 'center', justifyContent: 'center' }]}>
          {picture ? (
            <Image
              source={{ uri: picture.uri }}
              onError={fail}
              style={{ width: '100%', height: '100%' }}
            />
          ) : (
            <ActivityIndicator color={t.muted} />
          )}
        </View>
      </Pressable>
      {!!caption && (
        <Text
          variant="label"
          color="muted"
          numberOfLines={2}
          style={{ width: frame.width, fontWeight: '400' }}
        >
          {caption}
        </Text>
      )}
      {full && picture && (
        <FullPicture uri={picture.uri} label={label} onClose={() => setFull(false)} />
      )}
    </View>
  );
}
