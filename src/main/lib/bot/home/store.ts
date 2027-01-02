import { and, eq } from 'drizzle-orm';
import { canRunBot } from '../../../../shared/lib/ai-providers';
import { BOT_PROFILE, type BotProfile } from '../../../../shared/types/bot';
import type { getDatabase } from '../../db';
import { getPreference, setPreference } from '../../db/repos/composer-settings';
import { chats, claudeCodeCredentials, subChats } from '../../db/schema';
import { BOT_HOME_KEY } from '../../db/schema/bot-jobs';
import { type BotChat, claudeLogin, insertBotChat } from '../store';

type Db = ReturnType<typeof getDatabase>;

const PROFILE_KEY = 'bot.profile';
const SEEN_KEY = 'bot.seenAt';
const ASKED_KEY = 'bot.askedAt';
const STAYS_OFF_KEY = 'bot.stays-off';

export const readHome = (db: Db): BotChat | null =>
  getPreference<BotChat>(db, BOT_HOME_KEY) ?? null;

export const isBotHome = (db: Db, chatId: string): boolean => readHome(db)?.chatId === chatId;

export const readProfile = (db: Db): BotProfile => ({
  ...BOT_PROFILE,
  ...getPreference<Partial<BotProfile>>(db, PROFILE_KEY),
});

/** When the owner last had the bot open, and when a job last started to need them. */
export const readSeenAt = (db: Db): number => getPreference<number>(db, SEEN_KEY) ?? 0;
export const saveSeenAt = (db: Db, at: number): void => setPreference(db, SEEN_KEY, at);
export const readAskedAt = (db: Db): number => getPreference<number>(db, ASKED_KEY) ?? 0;
export const saveAskedAt = (db: Db, at: number): void => setPreference(db, ASKED_KEY, at);

/** The sites the instructions rule out, and the instructions they were read from. */
type StaysOff = { text: string; sites: string[] };
export const readStaysOff = (db: Db): StaysOff =>
  getPreference<StaysOff>(db, STAYS_OFF_KEY) ?? { text: '', sites: [] };
export const saveStaysOff = (db: Db, off: StaysOff): void => setPreference(db, STAYS_OFF_KEY, off);

/** The login the chat runs on; null when it was removed, or there never was one. */
function loginOf(
  db: Db,
  { chatId, subChatId }: BotChat,
): { login: string | null; type: string | null } | undefined {
  return db
    .select({ login: claudeCodeCredentials.id, type: claudeCodeCredentials.type })
    .from(chats)
    .innerJoin(subChats, and(eq(subChats.chatId, chats.id), eq(subChats.id, subChatId)))
    .leftJoin(claudeCodeCredentials, eq(claudeCodeCredentials.id, chats.accountId))
    .where(eq(chats.id, chatId))
    .get();
}

/** Whether the owner moved the chat to an AI other than Claude. */
export function isOnOtherAi(db: Db): boolean {
  const home = readHome(db);
  const known = home ? loginOf(db, home) : undefined;
  return Boolean(known?.login) && !canRunBot(known?.type);
}

/** The one chat the bot has with its owner, made the first time, on the default Claude login. */
export function openHome(db: Db): BotChat & { needsLogin: boolean } {
  const home = readHome(db);
  const known = home ? loginOf(db, home) : undefined;
  if (home && known?.login) return { ...home, needsLogin: false };
  const accountId = claudeLogin(db);
  const needsLogin = accountId === null;
  if (home && known) {
    db.update(chats).set({ accountId }).where(eq(chats.id, home.chatId)).run();
    return { ...home, needsLogin };
  }
  return db.transaction(() => {
    const { name } = readProfile(db);
    const made = insertBotChat(db, { name, accountId, archivedAt: null });
    setPreference(db, BOT_HOME_KEY, made);
    return { ...made, needsLogin };
  });
}

/** Saves how the bot looks; its chat goes by its name, so the phone shows that too. */
export function saveProfile(db: Db, change: Partial<BotProfile>): void {
  const profile = { ...readProfile(db), ...change };
  const home = readHome(db);
  db.transaction(() => {
    setPreference(db, PROFILE_KEY, profile);
    if (!home) return;
    const { name } = profile;
    db.update(chats).set({ name }).where(eq(chats.id, home.chatId)).run();
    db.update(subChats).set({ name }).where(eq(subChats.id, home.subChatId)).run();
  });
}
