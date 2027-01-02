import type { BotNewsWhen, BotRoutineWhen } from '../../../../shared/types/bot';
import { findApp, isWork, tellsOf } from '../../apps/installed';

/** Whether the bot starts on this news by itself, as it is something the owner gave it to do. */
export const isGivenBy = ({ appId, event }: BotNewsWhen): boolean =>
  isWork(findApp(appId)?.local?.bot, event);

/** Whether the app may tell the owner this now, in the words they agreed to. Only then does it start
 * a task. */
export const mayTell = (when: BotNewsWhen): boolean =>
  !isGivenBy(when) && tellsOf(findApp(when.appId)?.local?.bot).get(when.event) === when.words;

/** What the app says this news is, whether or not the owner turned it off. */
export const listedWords = ({ appId, event }: BotNewsWhen): string | undefined =>
  new Map(Object.entries(findApp(appId)?.local?.bot?.tells ?? {})).get(event);

/** What a task waits for, in plain words. */
export function whenSays(when: BotNewsWhen): string {
  const app = findApp(when.appId);
  if (!app) return 'Its app is gone';
  const words = listedWords(when);
  if (words === undefined) return `${app.name} doesn’t tell this anymore`;
  if (words !== when.words) return `${app.name} changed, so ask me for this again`;
  return `When ${app.name} says: ${words}${mayTell(when) ? '' : ' (turned off)'}`;
}

/** Whether two tasks start on the same news of the same app, in the same words. */
export const isSameNews = (one: BotRoutineWhen | undefined, other: BotNewsWhen): boolean =>
  one?.kind === 'event' &&
  one.appId === other.appId &&
  one.event === other.event &&
  one.words === other.words;
