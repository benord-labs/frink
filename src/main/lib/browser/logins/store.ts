import { sql } from 'drizzle-orm';
import { safeStorage } from 'electron';
import { z } from 'zod';
import type { SavedLogin } from '../../../../shared/types/login';
import { decryptToken, encryptToken } from '../../credentials/token-crypto';
import type { getDatabase } from '../../db';
import { getPreference, setPreference } from '../../db/repos/composer-settings';

type Db = ReturnType<typeof getDatabase>;

const loginSchema = z.object({
  username: z.string(),
  password: z.string(),
  /** Where the site's form sent it when it was given. */
  sendsTo: z.string(),
});
export type Login = z.output<typeof loginSchema>;

/** The site is sealed in too. An agent with a shell can write to the database, and could otherwise
 * have a login typed at a site of its own by moving it there. */
const sealedSchema = z.object({ origin: z.string(), login: loginSchema });

/** By origin. `secret` is the whole login and its site, sealed with a key the system keeps. */
type Saved = Record<string, { secret: string; savedAt: number }>;

const KEY = 'browser.logins';
const readAll = (db: Db): Saved => getPreference<Saved>(db, KEY) ?? {};

/** Writes them, and leaves nothing of the earlier ones in the database or its log. */
function writeAll(db: Db, saved: Saved): void {
  db.run(sql`PRAGMA secure_delete = ON`);
  setPreference(db, KEY, saved);
  db.run(sql`PRAGMA wal_checkpoint(TRUNCATE)`);
}

/** Whether the system keeps keys here. On Linux without a keyring Electron falls back to a fixed
 * one, which anybody could use. */
export function canSaveLogins(): boolean {
  if (!safeStorage.isEncryptionAvailable()) return false;
  return process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text';
}

function unseal(origin: string, secret: string): Login | null {
  if (!canSaveLogins()) return null;
  try {
    const sealed = sealedSchema.parse(JSON.parse(decryptToken(secret) ?? ''));
    return sealed.origin === origin ? sealed.login : null;
  } catch {
    return null;
  }
}

export function readLogin(db: Db, origin: string): Login | null {
  const saved = readAll(db)[origin];
  return saved ? unseal(origin, saved.secret) : null;
}

export function saveLogin(db: Db, origin: string, login: Login): void {
  if (!canSaveLogins()) return;
  const secret = encryptToken(JSON.stringify({ origin, login }));
  writeAll(db, { ...readAll(db), [origin]: { secret, savedAt: Date.now() } });
}

export function deleteLogin(db: Db, origin: string): void {
  const { [origin]: _gone, ...rest } = readAll(db);
  writeAll(db, rest);
}

export function listLogins(db: Db): SavedLogin[] {
  return Object.entries(readAll(db))
    .map(([origin, { secret, savedAt }]) => ({
      origin,
      host: new URL(origin).host,
      username: unseal(origin, secret)?.username ?? null,
      savedAt,
    }))
    .sort((a, b) => a.host.localeCompare(b.host));
}
