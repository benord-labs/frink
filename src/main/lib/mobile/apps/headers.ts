import type { IncomingMessage } from 'node:http';
import { isAppAddress } from '../../../../shared/lib/mobile-app-link';
import { KEEP_SIGNED_IN_S } from '../../browser/profile';

type Pairs = Array<[string, string]>;

/** What a page may tell its app. Host and Origin are the computer's to say, and a login of Frink's or
 * a claim about where a request came from never passes. */
const ASKED = new Set([
  'accept',
  'accept-encoding',
  'accept-language',
  'cache-control',
  'content-type',
  'cookie',
  'if-match',
  'if-modified-since',
  'if-none-match',
  'if-range',
  'if-unmodified-since',
  'last-event-id',
  'range',
  'rsc',
  'turbo-frame',
  'user-agent',
]);
const ANSWERED = new Set([
  'accept-ranges',
  'cache-control',
  'content-disposition',
  'content-encoding',
  'content-language',
  'content-range',
  'content-security-policy',
  'content-type',
  'etag',
  'expires',
  'last-modified',
  'link',
  'permissions-policy',
  'referrer-policy',
  'vary',
]);
/** Headers web frameworks make up for their own pages. */
const FRAMEWORK = /^(x|hx|next)-/;
const ROUTING = /^x-(client|forwarded|frink|http-method|middleware|original|real|rewrite)/;
const isFramework = (name: string) => FRAMEWORK.test(name) && !ROUTING.test(name);

/** A browser keeps a cookie named "__Host-" or "__Secure-" only over https, so on the phone it goes by
 * another name. One the app itself named "frink-" gets a second "frink-", so the two never meet. */
const phoneCookieName = (cookie: string) =>
  cookie.replace(/^\s*(?:__(?=(?:host|secure)-)|(?=frink-))/i, 'frink-');
const appCookies = (cookies: string) =>
  cookies
    .replace(/(^|;\s*)frink-(?=(?:host|secure)-)/gi, '$1__')
    .replace(/(^|;\s*)frink-(?=frink-)/gi, '$1');

export function askedHeaders(pairs: Pairs, method: string, origin: string): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const [raw, value] of pairs) {
    const name = raw.toLowerCase();
    if (ASKED.has(name) || isFramework(name))
      headers[name] = name === 'cookie' ? appCookies(value) : value;
  }
  if (method !== 'GET' && method !== 'HEAD') headers.origin = origin;
  return headers;
}

/** The phone serves the app without https and at an address of its own, where a cookie that asks for
 * either of these would be thrown away. One without an end would go each time the app is closed. */
function phoneCookie(cookie: string): string {
  const parts = phoneCookieName(cookie)
    .split(';')
    .filter((part, index) => index === 0 || !/^\s*(secure|domain|partitioned)\s*(=|$)/i.test(part));
  const ends = parts.some((part, index) => index > 0 && /^\s*(expires|max-age)\s*=/i.test(part));
  return [...parts, ...(ends ? [] : [` Max-Age=${KEEP_SIGNED_IN_S}`])].join(';');
}

/** The app's own address becomes a path, so the page stays in the app; another site stays whole and
 * is never followed here. */
function phoneLocation(location: string, asked: URL): string {
  const url = new URL(location, asked);
  if (!isAppAddress(url, asked.origin)) return url.href;
  // "//name" would be another site.
  return url.pathname.replace(/^\/\//, '/.//') + url.search + url.hash;
}

export function answeredHeaders({ headers }: IncomingMessage, asked: URL): Pairs {
  const pairs: Pairs = [];
  for (const [name, value] of Object.entries(headers)) {
    // Only a header that may come more than once is a list, and "set-cookie" is taken below.
    if (value === undefined || Array.isArray(value)) continue;
    if (ANSWERED.has(name) || isFramework(name)) pairs.push([name, value]);
  }
  for (const cookie of headers['set-cookie'] ?? []) pairs.push(['set-cookie', phoneCookie(cookie)]);
  if (headers.location && URL.canParse(headers.location, asked))
    pairs.push(['location', phoneLocation(headers.location, asked)]);
  return pairs;
}
