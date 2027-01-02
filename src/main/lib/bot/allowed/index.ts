import { findApp } from '../../apps/installed';
import { knowRules, rulesOut } from '../home/avoid';
import { botHost } from '../host';
import type { BotScope } from '../scope';
import { type BotJobRow, isSignedOut, lookNumber } from '../store';

/** The owner may have changed the app's sites, or turned it off, since the job was asked for. */
export function stillAllowed({ sourceKind, sourceId, sites }: BotJobRow): boolean {
  if (sourceKind === 'routine') return true;
  const rule = findApp(sourceId)?.local?.bot;
  if (!rule || rule.mode === 'off' || sites === 'any') return false;
  return sites.every((site) => rule.sites.includes(site));
}

/** What a job may do. One that only reads just gets the app tools that say they do. */
export async function limitsOf(
  job: Pick<BotJobRow, 'apps' | 'sites' | 'sourceKind' | 'key'>,
): Promise<Pick<BotScope, 'apps' | 'sites' | 'isLook' | 'isSignedOut'>> {
  const { apps, sites } = job;
  const ways = { isLook: lookNumber(job) > 0, isSignedOut: isSignedOut(job) };
  if (sites !== 'any' && !ways.isLook) return { ...ways, apps, sites: new Set(sites) };
  const reading = apps.map(async ({ appId }) => ({
    appId,
    tools: await botHost.readOnlyTools(appId),
  }));
  if (sites === 'any') await knowRules();
  const read = await Promise.all(reading);
  return { ...ways, apps: read, sites: sites === 'any' ? { except: rulesOut } : new Set(sites) };
}
