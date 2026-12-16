// Address resolution adapted from T3 Code (packages/shared/src/preview.ts), MIT licence.

/** Thrown for an address the in-app browser will not open. The message is shown to people. */
export class BrowserUrlError extends Error {
  override name = 'BrowserUrlError';
}

const SEARCH_URL = 'https://duckduckgo.com/?q=';
const SCHEME_PATTERN = /^([a-z][a-z\d+.-]*):/i;
const SCHEME_WITH_AUTHORITY_PATTERN = /^[a-z][a-z\d+.-]*:\/\//i;
// `localhost:5173/x` looks like scheme `localhost:`; a host followed by a port is a bare address.
const BARE_HOST_PORT_PATTERN = /^[^/?#:@\s]+:\d+(?:[/?#]|$)/;
const IPV4_LOOPBACK_PATTERN = /^127\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const IP_ADDRESS_PATTERN = /^(?:\d{1,3}(?:\.\d{1,3}){3}|\[[\da-f:.]+\])$/i;
const DOTTED_HOST_PATTERN = /^[^.\s]+(?:\.[^.\s]+)+\.?$/;

/** Loopback: localhost, *.localhost, 127.0.0.0/8 and ::1. Accepts a `URL.hostname`, brackets included. */
export function isLoopbackHost(host: string): boolean {
  const h = host.toLowerCase().replace(/\.$/, '');
  if (h === 'localhost' || h.endsWith('.localhost')) return true;
  if (h === '::1' || h === '[::1]') return true;
  const octets = IPV4_LOOPBACK_PATTERN.exec(h);
  return octets !== null && octets.slice(1).every((part) => Number(part) <= 255);
}

/** A URL's scheme with its colon, e.g. `https:`; '' when the text is not a URL. */
export function urlScheme(url: string): string {
  try {
    return new URL(url).protocol;
  } catch {
    return '';
  }
}

/** The http(s) origin of a URL, or null for anything else (about:blank, file:, bad input). */
export function toOrigin(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.origin : null;
  } catch {
    return null;
  }
}

/** The origin a document belongs to; a blob: URL carries the origin that created it. */
export function documentOrigin(url: string): string | null {
  if (!/^blob:/i.test(url)) return toOrigin(url);
  const { origin } = new URL(url);
  return origin === 'null' ? null : toOrigin(origin);
}

/** Stands for a document no site grant covers, such as data:, file: or view-source:. */
export const OPAQUE_ORIGIN = 'null';

const BLANK_PAGE_PATTERN = /^about:blank(?:[?#]|$)/i;

/** A top page's real origin: null only for a blank page no site made (`frameOrigin`, when known,
 * says who made it), the creator's origin for blob:, else OPAQUE_ORIGIN. */
export function topDocumentOrigin(url: string, frameOrigin?: string): string | null {
  if (url === '' || BLANK_PAGE_PATTERN.test(url)) {
    if (frameOrigin === undefined || frameOrigin === OPAQUE_ORIGIN) return null;
    return toOrigin(frameOrigin) ?? OPAQUE_ORIGIN;
  }
  try {
    return documentOrigin(url) ?? OPAQUE_ORIGIN;
  } catch {
    return OPAQUE_ORIGIN;
  }
}

/** A frame origin the top page's grant covers without its own: the top origin, or a local page. */
export function isSharedFrameOrigin(origin: string, topOrigin: string | null): boolean {
  return origin === topOrigin || isLoopbackHost(new URL(origin).hostname);
}

/** The site of a frame the agent may not read, or null for one it may: a shared origin, a
 * document its parent made (about:, data:), or a site with a grant of its own. */
export async function hiddenFrameSite(
  url: string,
  topOrigin: string | null,
  mayReadFrame?: (origin: string) => Promise<boolean>,
): Promise<string | null> {
  if (/^(about|data):/i.test(url)) return null;
  const origin = documentOrigin(url);
  if (!origin) return 'unknown';
  if (isSharedFrameOrigin(origin, topOrigin)) return null;
  return (await mayReadFrame?.(origin)) ? null : origin;
}

function unsupported(): BrowserUrlError {
  return new BrowserUrlError(
    'The browser can only open web pages (addresses starting http or https).',
  );
}

function hasExplicitScheme(input: string): boolean {
  return SCHEME_PATTERN.test(input) && !BARE_HOST_PORT_PATTERN.test(input);
}

function parseWebUrl(candidate: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new BrowserUrlError('That is not a web address. Check it for typos.');
  }
  if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.hostname) {
    throw unsupported();
  }
  return parsed;
}

/**
 * Turn an agent-supplied address into a URL: a bare loopback host gets http, any other bare host
 * gets https, and every scheme other than http, https and about:blank is refused.
 */
export function normalizeAgentUrl(input: string): URL {
  const trimmed = input.trim();
  if (!trimmed) throw new BrowserUrlError('Enter a web address to open.');
  if (trimmed.toLowerCase() === 'about:blank') return new URL('about:blank');
  if (hasExplicitScheme(trimmed)) return parseWebUrl(trimmed);
  const asHttp = parseWebUrl(`http://${trimmed}`);
  return isLoopbackHost(asHttp.hostname) ? asHttp : parseWebUrl(`https://${trimmed}`);
}

function looksLikeHost(input: string): boolean {
  if (BARE_HOST_PORT_PATTERN.test(input)) return true;
  const host = input.split(/[/?#]/, 1)[0]?.replace(/^[^@]*@/, '') ?? '';
  return isLoopbackHost(host) || IP_ADDRESS_PATTERN.test(host) || DOTTED_HOST_PATTERN.test(host);
}

/** What the user typed in the address field: a URL to open, or a web search for anything else. */
export function resolveAddressBarInput(input: string): string {
  const trimmed = input.trim();
  const singleToken = !/\s/.test(trimmed);
  if (
    SCHEME_WITH_AUTHORITY_PATTERN.test(trimmed) ||
    (singleToken && (hasExplicitScheme(trimmed) || looksLikeHost(trimmed)))
  ) {
    return normalizeAgentUrl(trimmed).href;
  }
  if (!trimmed) throw new BrowserUrlError('Enter a web address or something to search for.');
  return `${SEARCH_URL}${encodeURIComponent(trimmed)}`;
}
