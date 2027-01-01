import { wrapPageText } from '../../../browser/safety/untrusted-content';
import { findApp, type InstalledApp, installedApps } from '../../../apps/installed';
import { usedUp } from '../answers';
import { agreedTo, agreedToLine, noteShown, spend, wordsOf } from '../consent';

/** Said to the bot as it is, so that it can put it right or ask the owner. */
export class ToolRefusal extends Error {}

function spendYes(key: string): void {
  spend(key);
  usedUp();
}

/** Holds a change back until the owner said yes to it, and says to the bot what to ask them. */
export function needsYes(key: string, ask: string): void {
  if (agreedTo(key)) return spendYes(key);
  noteShown(key);
  throw new ToolRefusal(`${ask} Call this again once they reply with a plain yes.`);
}

/** The same for one of the owner's instructions, which the bot has to have read out to them. */
export function needsYesToLine(doing: 'remember' | 'forget', line: string, ask: string): void {
  // She may read it out with a full stop and save it without one.
  const key = `${doing}:${wordsOf(line).join(' ')}`;
  if (agreedToLine(key, line, doing)) return spendYes(key);
  noteShown(key);
  throw new ToolRefusal(
    `${ask} Put it to them word for word: "${line}". Call this again once they reply with a plain yes.`,
  );
}

/** What apps and jobs say. They pass on what strangers wrote, so it is marked as data. */
export const asData = (text: string): string =>
  wrapPageText({ text, origin: 'apps', kind: 'app-data' }).text;

export function findAppCalled(name: string): InstalledApp {
  const apps = installedApps();
  const wanted = name.toLowerCase();
  const app = apps.find((each) => [each.id, each.name.toLowerCase()].includes(wanted));
  if (app) return app;
  const names = apps.map((each) => each.name).join(', ') || 'none';
  throw new ToolRefusal(`There is no app called ${name}. The owner's apps: ${names}.`);
}

export const appName = (id: string): string => findApp(id)?.name ?? id;
