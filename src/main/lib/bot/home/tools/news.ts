import type { BotNewsWhen } from '../../../../../shared/types/bot';
import { setAppTells } from '../../../apps';
import { type InstalledApp, tellsOf } from '../../../apps/installed';
import { botHost } from '../../host';
import { comingUp, isTold } from '../../routines';
import { isNews, shownJobs } from '../../store';
import { asksToHear, type NamedNews } from '../consent';
import { asData, needsYes, ToolRefusal } from './refusal';
import type { Input } from './schemas';

const NEWS_TOLD = 5;
/** Enough of the details to talk about them. */
const DETAILS_MAX = 500;

/** What an app can tell the owner, and whether it may now. */
export function newsOfApp({ local }: InstalledApp) {
  const on = tellsOf(local?.bot);
  return Object.entries(local?.bot?.tells ?? {}).map(([event, words]) => ({
    event,
    words,
    on: on.has(event),
  }));
}

/** One event of an app, or all it tells, to look for in what the owner wrote. */
export const namedNews = (app: InstalledApp, event?: string): NamedNews => ({
  app: app.name,
  tells: newsOfApp(app)
    .filter((each) => event === undefined || each.event === event)
    .map(({ words }) => words),
});

/** What the apps told last, newest first. */
export const lastNews = () =>
  shownJobs(botHost.getDatabase())
    .filter(isNews)
    .slice(0, NEWS_TOLD)
    .map(({ sourceName: app, summary: said, data }) => ({
      app,
      said,
      details: data?.slice(0, DETAILS_MAX),
    }));

/** Refuses an event the app does not tell, with what it does tell. */
function assertListed(app: InstalledApp, event: string): void {
  const news = newsOfApp(app);
  if (news.some((each) => each.event === event)) return;
  const all = news.length > 0 ? `It tells:\n${asData(JSON.stringify(news))}` : 'It tells nothing.';
  throw new ToolRefusal(
    `${app.name} does not tell ${event}. ${all}\nIf none of it is what the owner means, tell them so and offer the nearest thing.`,
  );
}

/** What a task may start on: news the app tells, and the owner did not turn off. */
export function newsWhen(app: InstalledApp, event: string): BotNewsWhen {
  assertListed(app, event);
  const when: BotNewsWhen = { kind: 'event', appId: app.id, event };
  if (isTold(when)) return when;
  throw new ToolRefusal(
    `The owner turned that news of ${app.name} off, so nothing starts on it. Ask them if it may be on again, then use set_app.`,
  );
}

/** Turns an app's news off or on. Off needs no yes, as it only ever ends something. */
export async function setNews(
  app: InstalledApp,
  news: NonNullable<Input<'set_app'>['news']>,
  event: string | undefined,
): Promise<string> {
  const { id, name, local } = app;
  if (!local?.bot?.tells) return `${name} tells the owner nothing, so there is nothing to change.`;
  if (event !== undefined) assertListed(app, event);
  if (news === 'on' && !asksToHear(namedNews(app, event))) {
    needsYes(`news:${id}:${event ?? ''}`, `Ask the owner if ${name} may tell them this again.`);
  }
  await setAppTells(id, news === 'on', event);
  const done = `Done: that news of ${name} is ${news}.`;
  const idle = comingUp().filter(
    ({ when }) => when.kind === 'event' && when.appId === id && !isTold(when),
  );
  if (news === 'on' || idle.length === 0) return done;
  const titles = idle.map(({ title }) => title).join(', ');
  return `${done} Tell them that these start on it, so they do nothing until it is on: ${titles}.`;
}
