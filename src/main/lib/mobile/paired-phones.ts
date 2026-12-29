import { join } from 'node:path';
import { app } from 'electron';
import { MobilePairingStore } from './pairing-store';

let opened: Promise<MobilePairingStore> | null = null;

/** The phones this computer knows. In its own file so that the bot can ask for them, as the rest of
 * mobile access reads the bot. */
export function pairedPhones(): Promise<MobilePairingStore> {
  opened ??= (async () => {
    const store = new MobilePairingStore(join(app.getPath('userData'), 'mobile.json'));
    await store.initialize();
    return store;
  })();
  return opened;
}
