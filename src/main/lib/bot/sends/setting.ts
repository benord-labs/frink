import type { getDatabase } from '../../db';
import { getPreference, setPreference } from '../../db/repos/composer-settings';

type Db = ReturnType<typeof getDatabase>;
const KEY = 'bot.asksToSend';

/** Whether the owner chose to see each message before it goes. Off until they do. */
export const asksToSend = (db: Db): boolean => getPreference<boolean>(db, KEY) ?? false;
export const saveAsksToSend = (db: Db, on: boolean): void => setPreference(db, KEY, on);
