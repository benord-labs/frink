import { realpath, stat } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import { findApp, siteSchema } from '../apps/installed';
import { readProfile } from './home/store';
import { botHost } from './host';
import { drawWait } from './replies';
import { botChanged, MOVED_ON, startJobs, tellOwner } from './runner';
import {
  type BotJobRow,
  countJobsSince,
  type DayNotice,
  findJobByKey,
  insertJob,
  moveJob,
  NEWS_KEY,
  type NewBotJob,
  readPaused,
  readToldDay,
  saveToldDay,
} from './store';

const JOBS_A_DAY = 60;
const BOT_DATA_MAX = 16_000;
const DAY_IS_FULL = `Today's ${JOBS_A_DAY} jobs are done. Ask again tomorrow.`;

/** Said to the app as it is. */
export class BotRefusal extends Error {
  constructor(
    readonly status: 400 | 403 | 404 | 409 | 422 | 429 | 502 | 504,
    message: string,
    /** When to ask again, for one that came too soon, or where a page went. */
    readonly more: { retryAfterMs?: number; url?: string } = {},
  ) {
    super(message);
  }
}

export const oneLine = z
  .string()
  .max(1_000)
  .transform((text) => text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\s]+/gu, ' ').trim());

/** Characters that show nothing, or show the words around them in another order. */
const UNSEEN = /(?![\n\t])[\p{Cc}\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]/gu;

/** Words by strangers. */
export const dataSchema = z.string().max(BOT_DATA_MAX).nullish();

export const filesSchema = z.array(z.string().min(1).max(4_096)).max(10);

const jobRequestSchema = z.object({
  key: z
    .string()
    .min(1)
    .max(200)
    .refine((key) => !key.startsWith(NEWS_KEY), `A key can't start with ${NEWS_KEY}`),
  title: oneLine.pipe(z.string().min(1).max(120)),
  instructions: z.string().trim().min(1).max(8_000),
  data: dataSchema,
  says: oneLine.pipe(z.string().max(80)).nullish(),
  preview: z
    .string()
    .transform((text) => text.replace(UNSEEN, '').trim())
    .pipe(z.string().max(600))
    .nullish(),
  tools: z.array(z.string().regex(/^[A-Za-z0-9_.-]{1,64}$/)).max(50),
  sites: z.array(siteSchema).max(20),
  files: filesSchema.default([]),
  /** It answers somebody who wrote to the owner, so it waits as they set. */
  isReply: z.boolean().optional(),
});
export type JobRequest = z.infer<typeof jobRequestSchema>;
/** A request as it arrives, in JSON. */
export const requestText = z.string().transform((text, issues) => {
  try {
    return JSON.parse(text);
  } catch {
    issues.addIssue('The request is not JSON.');
    return z.NEVER;
  }
});
export const jobRequestJson = requestText.pipe(jobRequestSchema);

export function startOfToday(): number {
  return new Date(botHost.now()).setHours(0, 0, 0, 0);
}

/** Tells the owner something they need to hear only once a day. Asleep, it is left for later. */
export function tellOnceToday(notice: DayNotice, words: string): void {
  const db = botHost.getDatabase();
  const today = startOfToday();
  if (readPaused(db) || readToldDay(db, notice) === today) return;
  saveToldDay(db, notice, today);
  botHost.notify(readProfile(db).name, words);
}

/** Whether another job may start today. The owner is told once, on the first that may not. */
export function dayHasRoom(): boolean {
  if (countJobsSince(botHost.getDatabase(), startOfToday()) < JOBS_A_DAY) return true;
  tellOnceToday('fullDay', `That was my ${JOBS_A_DAY}th job today, so I’ll go on tomorrow.`);
  return false;
}

/** Saves a job, tells the owner if it waits for them, and starts what may run. */
export function takeJob(job: Omit<NewBotJob, 'createdAt'>): BotJobRow {
  const row = insertJob(botHost.getDatabase(), { ...job, createdAt: botHost.now() });
  tellOwner(row);
  botChanged();
  startJobs();
  return row;
}

/** Tries a job that failed once more, in the chat it ran in, so it sees how far it got. */
export function retryJob(id: string): void {
  if (!dayHasRoom()) throw new TRPCError({ code: 'CONFLICT', message: DAY_IS_FULL });
  const row = moveJob(botHost.getDatabase(), id, ['failed'], {
    state: 'queued',
    createdAt: botHost.now(),
    startedAt: null,
    endedAt: null,
    seenAt: null,
    wroteAt: null,
    waitMs: null,
  });
  if (!row) throw new TRPCError({ code: 'CONFLICT', message: MOVED_ON });
  botChanged();
  startJobs();
}

/** The file's real path. A link is followed first, so none leads out of the app's folder. */
export async function fileInside(folder: string, file: string): Promise<string> {
  const real = await realpath(resolve(folder, file)).catch(() => null);
  const path = real && relative(await realpath(folder), real);
  const inside = !!path && path.split(sep)[0] !== '..' && !isAbsolute(path);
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
  if (rule.sites.length === 0) {
    throw new BotRefusal(
      403,
      'This app names no sites in its frink-app.json, so it gives the bot no jobs.',
    );
  }
  const other = sites.find((site) => !rule.sites.includes(site));
  if (other !== undefined) {
    throw new BotRefusal(403, `${other} is not one of the sites the owner allowed.`);
  }
  if (!dayHasRoom()) {
    throw new BotRefusal(429, DAY_IS_FULL);
  }
  return takeJob({
    sourceKind: 'app',
    sourceId: appId,
    sourceName: app.name,
    key,
    title,
    instructions,
    data: request.data?.trim() || null,
    says: request.says || null,
    preview: request.preview || null,
    apps: [{ appId, tools }],
    sites,
    files,
    waitMs: request.isReply ? drawWait() : null,
    state: rule.mode === 'auto' ? 'queued' : 'waiting',
  });
}
