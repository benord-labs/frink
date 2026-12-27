import { TRPCError } from '@trpc/server';
import { z } from 'zod';
import {
  BrowserUrlError,
  isLoopbackHost,
  normalizeAgentUrl,
} from '../../../shared/lib/browser/origin';
import type { AppDescription } from '../../../shared/types/apps';
import { type FaviconFetch, readCapped, readFavicon } from '../browser/page-status';
import { appFields, appPathSchema, appUrl } from './installed';

const DESCRIPTION_PATH = '/.well-known/frink-app.json';
const FETCH_TIMEOUT_MS = 5_000;

const BAD_ADDRESS = 'Use an https address, or a local one like http://localhost:3000.';
const NO_ANSWER = "We couldn't find an app at that address. Check it's running, then try again.";
const NOT_SET_UP = "That app isn't set up for Frink yet.";

const fileSchema = z.object({
  ...appFields,
  version: z.literal(1),
  icon: appPathSchema.nullish(),
});

function badRequest(message: string): TRPCError {
  return new TRPCError({ code: 'BAD_REQUEST', message });
}

/** The origin of a typed address: https anywhere, http only on this machine, never a login in it. */
export function readAppOrigin(address: string): string {
  try {
    const { protocol, hostname, username, password, origin } = normalizeAgentUrl(address);
    const allowed = protocol === 'https:' || (protocol === 'http:' && isLoopbackHost(hostname));
    if (allowed && !username && !password) return origin;
  } catch (error) {
    if (!(error instanceof BrowserUrlError)) throw error;
  }
  throw badRequest(BAD_ADDRESS);
}

async function readDescriptionFile(
  origin: string,
  fetchFromApp: FaviconFetch,
): Promise<z.output<typeof fileSchema>> {
  let body: Buffer | null;
  try {
    const signal = AbortSignal.timeout(FETCH_TIMEOUT_MS);
    const response = await fetchFromApp(appUrl(origin, DESCRIPTION_PATH), { signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    body = await readCapped(response);
  } catch {
    throw badRequest(NO_ANSWER);
  }
  try {
    return fileSchema.parse(JSON.parse(body?.toString('utf8') ?? ''));
  } catch {
    throw badRequest(NOT_SET_UP);
  }
}

/** Asks the app at a typed address to describe itself. Its answer is untrusted; nothing is saved. */
export async function describeApp(address: string, cancel?: AbortSignal): Promise<AppDescription> {
  const origin = readAppOrigin(address);
  const done = new AbortController();
  // Never leaves the app's origin and never carries a login.
  const fetchFromApp: FaviconFetch = (url, { signal }) =>
    fetch(url, {
      signal: AbortSignal.any([signal, done.signal, ...(cancel ? [cancel] : [])]),
      redirect: 'error',
      credentials: 'omit',
    });
  try {
    const { version: _version, icon, ...app } = await readDescriptionFile(origin, fetchFromApp);
    return {
      ...app,
      origin,
      icon: icon ? await readFavicon([appUrl(origin, icon)], fetchFromApp) : null,
    };
  } finally {
    // A reply left unread makes Node throw where nothing can catch it once the app hangs up.
    done.abort();
  }
}
