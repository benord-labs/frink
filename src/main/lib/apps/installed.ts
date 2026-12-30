import { realpathSync } from 'node:fs';
import { sep } from 'node:path';
import { TRPCError } from '@trpc/server';
import { Mutex } from 'async-mutex';
import { z } from 'zod';
import { toOrigin } from '../../../shared/lib/browser/origin';
import { type AppCommands, type AppDescription, appBrowserKey } from '../../../shared/types/apps';
import type { AppBotRequest, BotMode } from '../../../shared/types/bot';
import { getDatabase } from '../db';
import { getPreference, setPreference } from '../db/repos/composer-settings';

// Storage only. The in-app browser imports this file, so it must not import the browser.

/** Where apps are kept. Injection seam for tests; production keeps the default. */
export const appStorage = { getDatabase };

const INSTALLED_KEY = 'apps.installed';
const APP_KEY_PREFIX = appBrowserKey('');
// Control characters, line separators and marks that reorder text: none belongs in a one-line label.
const NOT_PLAIN_TEXT = /[\p{Cc}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]+/gu;

/** Never cleaned, only refused: what the owner reads has to be exactly what runs. */
const commandLine = z
  .string()
  .trim()
  .max(500)
  .regex(/^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]*$/u);

export const appCommandsSchema = z.object({
  setup: commandLine.nullish().transform((line) => line || null),
  start: commandLine.min(1),
});

/** The app list and the MCP files are read, changed and written back; one change runs at a time. */
export const appChanges = new Mutex();

function plainLine(max: number) {
  return z
    .string()
    .transform((text) =>
      [...text.replace(NOT_PLAIN_TEXT, ' ').trim()].slice(0, max).join('').trim(),
    );
}

/** A path on the app's own origin; "//host" and "/\host" would name another one. */
export const appPathSchema = z
  .string()
  .max(512)
  .regex(/^\/(?![/\\])/);

/** What the description file and the stored record hold alike. */
export const appFields = {
  id: z
    .string()
    .max(32)
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
  name: plainLine(40).pipe(z.string().min(1)),
  description: plainLine(160)
    .nullish()
    .transform((text) => text ?? ''),
  page: appPathSchema,
  mcp: z
    .object({ url: appPathSchema, auth: z.enum(['bearer', 'none']) })
    .nullish()
    .transform((mcp) => mcp ?? null),
};

/** A site is its origin alone: that is what the owner is shown, and what the bot is kept to. */
export const siteSchema = z
  .string()
  .max(2_048)
  .transform((url, issues) => {
    const origin = toOrigin(url);
    if (!origin) issues.addIssue('A site is an address that starts with https:// or http://.');
    return origin ?? '';
  });

const TELLS_MAX = 10;

/** News by its id. None is the same as leaving it out. */
const tellsSchema = z
  .record(z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/), plainLine(80).pipe(z.string().min(1)))
  .refine((tells) => Object.keys(tells).length <= TELLS_MAX, `At most ${TELLS_MAX} events.`)
  .nullish()
  .transform((tells) => (tells && Object.keys(tells).length > 0 ? tells : undefined));

/** News that is work for the bot. None is the same as leaving it out. */
const givesSchema = z
  .array(z.string())
  .max(TELLS_MAX)
  .nullish()
  .transform((gives) => (gives && gives.length > 0 ? [...new Set(gives)] : undefined));

/** Sites whose pages the app reads itself. None is the same as leaving it out. */
const readsSchema = z
  .array(siteSchema)
  .max(5)
  .nullish()
  .transform((reads) => (reads && reads.length > 0 ? [...new Set(reads)] : undefined));

const botFields = {
  sites: z.array(siteSchema).max(20).default([]),
  why: plainLine(160).pipe(z.string().min(1)),
  tells: tellsSchema,
  gives: givesSchema,
  reads: readsSchema,
};

/** What an app's file asks of the bot. */
export const appBotSchema = z
  .object(botFields)
  .refine(
    ({ sites, tells, reads }) => sites.length > 0 || tells || reads,
    'Name a site, something it tells, or a site it reads.',
  )
  .refine(
    ({ tells = {}, gives = [] }) => gives.every((event) => Object.hasOwn(tells, event)),
    'What it gives the bot has to be in "tells" too.',
  );

/** The news the owner turned off: some of it by id, or all, also what the app adds later. */
type Muted = string[] | 'all';
type AppBot = AppBotRequest & { mode: BotMode; muted?: Muted };

const storedAppSchema = z.object({
  ...appFields,
  origin: z.string().refine((origin) => toOrigin(origin) === origin),
  icon: z.string().startsWith('data:image/').nullable(),
  local: z
    .object({
      folder: z.string().min(1),
      commands: appCommandsSchema,
      hasRun: z.boolean(),
      setupDue: z.boolean(),
      bot: z
        .object({
          ...botFields,
          mode: z.enum(['off', 'ask', 'auto']),
          muted: z.union([z.literal('all'), z.array(z.string())]).optional(),
        })
        .optional(),
    })
    .nullish()
    .transform((local) => local ?? null),
});

/** How Frink runs an app from its folder. */
type LocalRun = {
  /** Its real path. */
  folder: string;
  /** The commands the owner allowed. */
  commands: AppCommands;
  /** Whether the app has ever answered. Until then it is not set up, and its port may change. */
  hasRun: boolean;
  /** The next start sets it up first: its commands are new, or it did not start last time. */
  setupDue: boolean;
  /** What the owner let it ask of the bot, whether it still has to ask each time, and which of its
   * news they turned off. */
  bot?: AppBot;
};

/** `local` is null for an app added by address. */
export type InstalledApp = AppDescription & { local: LocalRun | null };
export type LocalApp = InstalledApp & { local: LocalRun };

export function isLocal(app: InstalledApp): app is LocalApp {
  return app.local !== null;
}

const isMuted = (muted: Muted | undefined, event: string): boolean =>
  muted === 'all' || (muted?.includes(event) ?? false);

/** What an app may tell the owner now, by event: what it lists, without what they turned off. */
export function tellsOf(bot: Pick<AppBot, 'tells' | 'muted'> | undefined): Map<string, string> {
  const listed = Object.entries(bot?.tells ?? {});
  return new Map(listed.filter(([event]) => !isMuted(bot?.muted, event)));
}

/** Whether this news is the owner giving the bot something to do. */
export const isWork = (bot: Pick<AppBot, 'gives'> | undefined, event: string): boolean =>
  bot?.gives?.includes(event) ?? false;

/** Joined, never resolved: `new URL(path, origin)` lets "/\t/evil.com" name another host. */
export function appUrl(origin: string, path: string): string {
  return new URL(origin + path).href;
}

/** Installed apps in the order they were added; a record that no longer parses is skipped. */
export function installedApps(): InstalledApp[] {
  const stored = getPreference<unknown>(appStorage.getDatabase(), INSTALLED_KEY);
  if (!Array.isArray(stored)) return [];
  return stored.flatMap((record) => {
    const parsed = storedAppSchema.safeParse(record);
    return parsed.success ? [parsed.data] : [];
  });
}

export function findApp(id: string): InstalledApp | undefined {
  return installedApps().find((app) => app.id === id);
}

export function requireApp(id: string): InstalledApp {
  const app = findApp(id);
  if (!app) throw new TRPCError({ code: 'NOT_FOUND', message: "That app isn't in Frink anymore." });
  return app;
}

/** The app whose page a browser key names, or null for a chat's; throws once the app is removed. */
export function appForBrowserKey(key: string): InstalledApp | null {
  return key.startsWith(APP_KEY_PREFIX) ? requireApp(key.slice(APP_KEY_PREFIX.length)) : null;
}

/** Adds the app, or updates it in its place. */
export function saveApp(app: InstalledApp): void {
  const apps = installedApps();
  const index = apps.findIndex((candidate) => candidate.id === app.id);
  setPreference(
    appStorage.getDatabase(),
    INSTALLED_KEY,
    index < 0 ? [...apps, app] : apps.with(index, app),
  );
}

export function deleteApp(id: string): void {
  setPreference(
    appStorage.getDatabase(),
    INSTALLED_KEY,
    installedApps().filter((app) => app.id !== id),
  );
}

/** Whether an added app runs from this folder or from one inside it. */
export function appRunsFrom(path: string): boolean {
  let root: string;
  try {
    root = realpathSync.native(path);
  } catch {
    return false;
  }
  return installedApps().some(
    ({ local }) => local !== null && `${local.folder}${sep}`.startsWith(`${root}${sep}`),
  );
}
