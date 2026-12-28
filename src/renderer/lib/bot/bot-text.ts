import type { BotRoutine, BotRoutineWhen } from '../../../shared/types/bot';
import { formatRelativeTime } from '../utils/format-time';

/** When a routine runs, in words. */
function whenText(when: BotRoutineWhen): string {
  if (when.kind === 'daily') return `Every day at ${when.time}`;
  return when.minutes === 1 ? 'Every minute' : `Every ${when.minutes} minutes`;
}

const clock = (at: number): string =>
  new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** When a routine runs, and how it has been going. */
export function routineText({ when, ...routine }: BotRoutine): string {
  const { lastRunAt, nothingNew, skippedAt, retryAt } = routine;
  const said = [whenText(when)];
  const ago = lastRunAt === null ? '' : formatRelativeTime(new Date(lastRunAt).toISOString());
  if (lastRunAt === null) said.push('not run yet');
  else said.push(nothingNew ? `checked ${ago}, nothing new` : `last run ${ago}`);
  if (retryAt !== null) said.push(`keeps failing, so it waits until ${clock(retryAt)}`);
  if (skippedAt !== null) said.push(`skipped ${clock(skippedAt)}, its last run wasn't over`);
  return said.join(' · ');
}

/** Sites as people say them; one that is not https keeps its scheme. */
export function sitesText(sites: string[]): string {
  return sites.map((site) => site.replace(/^https:\/\//, '')).join(', ');
}
