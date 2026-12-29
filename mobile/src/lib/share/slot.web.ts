import { sharedPayloadsSchema } from '@frink/shared/types/remote/mobile-share';
import type { ShareSlot } from './inbox';

// Browser previews have no share extension: this tab's storage and an event stand in for it.
export const SHARE_KEY = 'frink.mobile.share-slot';
export const SHARE_EVENT = 'frink-share';

export const shareSlot: ShareSlot = {
  read: () => sharedPayloadsSchema.parse(JSON.parse(sessionStorage.getItem(SHARE_KEY) ?? '[]')),
  clear: () => sessionStorage.removeItem(SHARE_KEY),
};

export function onShared(look: () => void) {
  window.addEventListener(SHARE_EVENT, look);
  return () => window.removeEventListener(SHARE_EVENT, look);
}
