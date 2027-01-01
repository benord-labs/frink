import type { BotNewsWhen } from '../../../../../shared/types/bot';
import { setAppTells } from '../../../apps';
import { type InstalledApp, isWork, tellsOf } from '../../../apps/installed';
import { botHost } from '../../host';
import { isGivenBy, mayTell } from '../../news/told';
import { comingUp } from '../../routines';
import { isNews, shownJobs } from '../../store';
import { isInLine } from '../given/store';
import { asData, ToolRefusal } from './refusal';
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
    ...(isWork(local?.bot, event) && { youStartOnItByYourself: true }),
  }));
}

/** What the apps told last, newest first. */
export const lastNews = () =>
  shownJobs(botHost.getDatabase())
    .filter((job) => isNews(job) && !isInLine(job))
    .slice(0, NEWS_TOLD)
    .map(({ sourceName: app, summary: said, data }) => ({
      app,
      said,
      details: data?.slice(0, DETAILS_MAX),
    }));

/** The words of an event. Refuses one the app does not tell, with what it does tell. */
function wordsOf(app: InstalledApp, event: string): string {
  const news = newsOfApp(app);
  const listed = news.find((each) => each.event === event);
  if (listed) return listed.words;
  const all = news.length > 0 ? `It tells:\n${asData(JSON.stringify(news))}` : 'It tells nothing.';
  throw new ToolRefusal(
    `${app.name} does not tell ${event}. ${all}\nIf none of it is what the owner means, tell them so and offer the nearest thing.`,
  );
}

/** What a task may start on: news the app tells, and the owner did not turn off. */
export function newsWhen(app: InstalledApp, event: string): BotNewsWhen {
  const words = wordsOf(app, event);
  const when: BotNewsWhen = { kind: 'event', appId: app.id, event, words };
  if (mayTell(when)) return when;
  if (isGivenBy(when)) {
    throw new ToolRefusal('You start on that by yourself, so it needs no task. Tell them so.');
  }
  throw new ToolRefusal(
    `The owner turned that news of ${app.name} off, so nothing starts on it. Ask them if it may be on again, then use set_app.`,
  );
}

/** Turns an app's news off or on. Neither needs a yes: the owner agreed to all of it with the app. */
export async function setNews(
  app: InstalledApp,
  news: NonNullable<Input<'set_app'>['news']>,
  event: string | undefined,
): Promise<string> {
  const { id, name, local } = app;
  if (!local?.bot?.tells) return `${name} tells the owner nothing, so there is nothing to change.`;
  if (event !== undefined) wordsOf(app, event);
  const done = `Done: that news of ${name} is ${news}.`;
  await setAppTells(id, news === 'on', event);
  const idle = comingUp().filter(
    ({ when }) =>
      when.kind === 'event' && when.appId === id && when.words !== null && !mayTell(when),
  );
  if (news === 'on' || idle.length === 0) return done;
  const titles = idle.map(({ title }) => title).join(', ');
  return `${done} Tell them that these start on it, so they do nothing until it is on: ${titles}.`;
}
