import log from 'electron-log';
import { z } from 'zod';
import { findApp, tellsOf } from '../../apps/installed';
import { captureContained } from '../../sentry';
import { botHost } from '../host';
import { BotRefusal, dataSchema, oneLine, requestText, startOfToday } from '../requests';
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
  return { app: app.name, words };
}

/** A task that trips takes no news with it: the news is told, and the next look starts the task. */
function startTasks(appId: string): void {
  try {
    startOnNews(appId);
  } catch (error) {
    log.warn('[bot] news started no task', error);
    captureContained(error, { surface: 'bot', stage: 'news' });
  }
}

/** Puts an app's news in the chat, tells the owner, and starts what waits for it. The same key is
 * told once. It arrives done, so it takes none of the day's jobs. */
export function tellNews(appId: string, { key: name, event, text, data }: News): BotJobRow {
  const db = botHost.getDatabase();
  const key = NEWS_KEY + name;
  const known = findJobByKey(db, appId, key);
  if (known) return known;
  const { app, words } = allowedWords(appId, event);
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
    files: [],
    state: 'done',
    summary: text,
    createdAt: now,
    endedAt: now,
  });
  // Asleep, it does not disturb the owner: the news waits in the chat.
  if (!readPaused(db)) tellOwner(news);
  botChanged();
  startTasks(appId);
  return news;
}
