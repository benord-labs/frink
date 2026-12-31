import { z } from 'zod';
import { findApp, isWork, tellsOf } from '../../apps/installed';
import { handOver } from '../home';
import { botHost } from '../host';
import {
  BotRefusal,
  dataSchema,
  fileInside,
  filesSchema,
  oneLine,
  requestText,
  startOfToday,
} from '../requests';
import { startOnNews } from '../routines';
import { botChanged, tellOwner } from '../runner';
import {
  type BotJobRow,
  countNewsSince,
  findJobByKey,
  insertJob,
  NEWS_KEY,
  readPaused,
} from '../store';

const NEWS_A_DAY = 100;

const newsSchema = z.object({
  key: z.string().min(1).max(200),
  event: z.string().max(32),
  text: oneLine.pipe(z.string().min(1).max(200)),
  data: dataSchema,
  files: filesSchema.optional(),
});
export type News = z.output<typeof newsSchema>;
/** News as it arrives, in JSON. */
export const newsJson = requestText.pipe(newsSchema);

/** The words the owner allowed for this event, or why the app may not tell it. */
function allowedWords(appId: string, event: string) {
  const app = findApp(appId);
  const bot = app?.local?.bot;
  if (!app || !bot?.tells) {
    const why = 'This app has no "tells" in its frink-app.json that the owner allowed.';
    throw new BotRefusal(403, why);
  }
  if (!Object.hasOwn(bot.tells, event)) {
    throw new BotRefusal(400, `${event} is not in "tells" in this app's frink-app.json.`);
  }
  const words = tellsOf(bot).get(event);
  if (words === undefined) throw new BotRefusal(403, 'The owner turned this news off.');
  return { app: app.name, words, isGiven: isWork(bot, event) };
}

/** Puts an app's news in the chat, tells the owner, and starts what waits for it. The same key is
 * told once. It arrives done, so it takes none of the day's jobs. `files` are real paths. */
export function tellNews(
  appId: string,
  { key: name, event, text, data }: Omit<News, 'files'>,
  files: string[] = [],
): BotJobRow {
  const db = botHost.getDatabase();
  const key = NEWS_KEY + name;
  const known = findJobByKey(db, appId, key);
  if (known) return known;
  const { app, words, isGiven } = allowedWords(appId, event);
  if (countNewsSince(db, appId, startOfToday()) >= NEWS_A_DAY) {
    throw new BotRefusal(429, `Today's ${NEWS_A_DAY} pieces of news are told. Go on tomorrow.`);
  }
  const now = botHost.now();
  const news = insertJob(db, {
    sourceKind: 'app',
    sourceId: appId,
    sourceName: app,
    key,
    title: words,
    instructions: event,
    data: data?.trim() || null,
    apps: [],
    sites: [],
    files,
    state: 'done',
    summary: text,
    createdAt: now,
    endedAt: now,
  });
  if (isGiven) handOver(news);
  // Asleep, it does not disturb the owner: the news waits in the chat.
  else if (!readPaused(db)) tellOwner(news);
  botChanged();
  startOnNews();
  return news;
}

/** News as an app sends it. Told once also when it comes twice at the same time, or again after its
 * photos are gone. */
export async function takeNews(appId: string, { files = [], ...news }: News): Promise<BotJobRow> {
  const folder = findApp(appId)?.local?.folder;
  const isKnown = findJobByKey(botHost.getDatabase(), appId, NEWS_KEY + news.key);
  if (isKnown || folder === undefined) return tellNews(appId, news);
  return tellNews(appId, news, await Promise.all(files.map((file) => fileInside(folder, file))));
}
