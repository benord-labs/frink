import type { BotJob } from '../../../shared/types/bot';

/** The jobs that wait for the owner: a yes before starting, or an answer. */
export function jobsNeedingOwner(jobs: BotJob[]): BotJob[] {
  return jobs.filter(({ state }) => state === 'waiting' || state === 'needs_you');
}
