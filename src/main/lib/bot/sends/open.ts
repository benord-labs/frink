import type { Written } from '../../../../shared/lib/browser/written';
import type { getDatabase } from '../../db';
import { getPreference, setPreference } from '../../db/repos/composer-settings';
import type { Tab } from './origin';

type Db = ReturnType<typeof getDatabase>;
export type Sender = Tab & { projectPath?: string };
type Open = { sender: Sender; written: Written };

const KEY = 'bot.openSends';

/** The cards that wait for the owner, kept for when Frink ends first. One for each chat. */
export const openSends = (db: Db): Open[] => getPreference<Open[]>(db, KEY) ?? [];

const others = (db: Db, { subChatId }: Tab): Open[] =>
  openSends(db).filter(({ sender }) => sender.subChatId !== subChatId);

export const saveOpenSend = (db: Db, open: Open): void =>
  setPreference(db, KEY, [...others(db, open.sender), open]);

/** Only this message: the chat may have asked about other words since. */
export function dropOpenSend(db: Db, { sender, written }: Open): void {
  const words = JSON.stringify(written);
  const saved = openSends(db);
  const left = saved.filter(
    (open) => open.sender.subChatId !== sender.subChatId || JSON.stringify(open.written) !== words,
  );
  if (left.length < saved.length) setPreference(db, KEY, left);
}
