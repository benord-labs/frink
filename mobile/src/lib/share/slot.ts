import { requireOptionalNativeModule } from 'expo';
import { AppState, Linking } from 'react-native';
import type { ShareSlot } from './inbox';

type Sharing = Pick<typeof import('expo-sharing'), 'getSharedPayloads' | 'clearSharedPayloads'>;

// Not the package: importing it throws on a build without it, and its hook loads a shared link.
const sharing = requireOptionalNativeModule<Sharing>('ExpoSharing');

export const shareSlot: ShareSlot = {
  read: () => sharing?.getSharedPayloads() ?? [],
  clear: () => sharing?.clearSharedPayloads(),
};

/** Calls `look` when there may be a new share: the extension saves it, then opens the app. */
export function onShared(look: () => void) {
  const state = AppState.addEventListener('change', (next) => next === 'active' && look());
  // Beside another app on an iPad this one is active already.
  const link = Linking.addEventListener('url', look);
  return () => {
    state.remove();
    link.remove();
  };
}
