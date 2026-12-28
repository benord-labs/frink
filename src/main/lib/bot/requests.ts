import { realpath, stat } from 'node:fs/promises';
import { isAbsolute, relative, resolve } from 'node:path';
import { z } from 'zod';
import { findApp, siteSchema } from '../apps/installed';
import { botHost } from './host';
import { botChanged, startJobs, tellOwner } from './runner';
import { type BotJobRow, countJobsSince, findJobByKey, insertJob, type NewBotJob } from './store';

const JOBS_A_DAY = 60;
const BOT_DATA_MAX = 16_000;

/** Said to the app as it is. */
export class BotRefusal extends Error {
  constructor(
    readonly status: 400 | 403 | 404 | 429,
    message: string,
  ) {
    super(message);
  }
}

const oneLine = z
  .string()
  .max(1_000)
  .transform((text) => text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\s]+/gu, ' ').trim());

const jobRequestSchema = z.object({
  key: z.string().min(1).max(200),
  title: oneLine.pipe(z.string().min(1).max(120)),
  instructions: z.string().trim().min(1).max(8_000),
  data: z.string().max(BOT_DATA_MAX).nullish(),
  tools: z.array(z.string().regex(/^[A-Za-z0-9_.-]{1,64}$/)).max(50),
  sites: z.array(siteSchema).max(20),
  files: z.array(z.string().min(1).max(4_096)).max(10).default([]),
});
export type JobRequest = z.infer<typeof jobRequestSchema>;
/** A request as it arrives, in JSON. */
export const jobRequestJson = z
  .string()
  .transform((text, issues) => {
    try {
      return JSON.parse(text);
    } catch {
      issues.addIssue('The request is not JSON.');
      return z.NEVER;
    }
  })
  .pipe(jobRequestSchema);

function startOfToday(): number {
  return new Date(botHost.now()).setHours(0, 0, 0, 0);
}

export function dayIsFull(): boolean {
  return countJobsSince(botHost.getDatabase(), startOfToday()) >= JOBS_A_DAY;
}

/** Saves a job, tells the owner if it waits for them, and starts what may run. */
export function takeJob(job: Omit<NewBotJob, 'createdAt'>): BotJobRow {
  const row = insertJob(botHost.getDatabase(), { ...job, createdAt: botHost.now() });
  tellOwner(row);
  botChanged();
  startJobs();
  return row;
}

/** The file's real path. A link is followed first, so none leads out of the app's folder. */
async function fileInside(folder: string, file: string): Promise<string> {
  const real = await realpath(resolve(folder, file)).catch(() => null);
  const path = real && relative(await realpath(folder), real);
  const inside = !!path && !path.startsWith('..') && !isAbsolute(path);
  if (!real || !inside || !(await stat(real)).isFile()) {
    throw new BotRefusal(400, `${file} is not a file in the app's folder.`);
  }
  return real;
}

/** A job an app asks for. Asking again under the same key gives the same job, whatever became of it. */
export async function requestJob(appId: string, request: JobRequest): Promise<BotJobRow> {
  const db = botHost.getDatabase();
  const { key, title, instructions, tools, sites } = request;
  const known = findJobByKey(db, appId, key);
  if (known) return known;
  const folder = findApp(appId)?.local?.folder;
  if (folder === undefined) throw new BotRefusal(404, 'This app is not in Frink anymore.');
  const files = await Promise.all(request.files.map((file) => fileInside(folder, file)));
  // Everything below is read after the last wait, so two requests at once still make one job.
  const twin = findJobByKey(db, appId, key);
  if (twin) return twin;
  const app = findApp(appId);
  const rule = app?.local?.bot;
  if (!app || !rule) {
    throw new BotRefusal(
      403,
      'This app has no "bot" in its frink-app.json that the owner allowed.',
    );
  }
  if (rule.mode === 'off') throw new BotRefusal(403, 'The owner turned the bot off for this app.');
  const other = sites.find((site) => !rule.sites.includes(site));
  if (other !== undefined) {
    throw new BotRefusal(403, `${other} is not one of the sites the owner allowed.`);
  }
  if (dayIsFull()) {
    throw new BotRefusal(429, `The bot does ${JOBS_A_DAY} jobs a day at most. Ask again tomorrow.`);
  }
  return takeJob({
    sourceKind: 'app',
    sourceId: appId,
    sourceName: app.name,
    key,
    title,
    instructions,
    data: request.data?.trim() || null,
    apps: [{ appId, tools }],
    sites,
    files,
    state: rule.mode === 'auto' ? 'queued' : 'waiting',
  });
}
