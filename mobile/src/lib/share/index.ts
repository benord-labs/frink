import * as Crypto from 'expo-crypto';
import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { tell } from '../../ui/tell';
import { appStore } from '../storage';
import { shareInbox } from './inbox';
import { copyPhoto } from './photo';
import { onShared, shareSlot } from './slot';

/** What came in through the iOS Share button and is not in a message box yet. */
export const shares = shareInbox({
  store: appStore,
  slot: shareSlot,
  copyPhoto,
  newId: Crypto.randomUUID,
  isActive: () => AppState.currentState === 'active',
  tell,
});

/** Brings in a share that opened the app, then each one that arrives while it runs. */
export function watchShares() {
  const look = () => void shares.take();
  look();
  return onShared(look);
}

export function useWaitingShares() {
  return useSyncExternalStore(shares.subscribe, shares.waiting, shares.waiting);
}
