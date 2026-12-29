import { type IncomingMessage, request as requestHttp } from 'node:http';
import { request as requestHttps } from 'node:https';
import { PassThrough, pipeline, type Readable } from 'node:stream';
import { constants, createGzip } from 'node:zlib';
import {
  APP_REQUEST_MAX_BYTES,
  APP_RESPONSE_MAX_BYTES,
  type AppRequestHead,
  appRequestHeadSchema,
  type AppResponseHead,
  packHead,
  fitsHead,
  unpackHead,
} from '../../../../shared/lib/mobile-app-link';
import { createPace, type Pace } from '../../../../shared/lib/mobile-app-link/pace';
import { MOBILE_ENVELOPE_PART_BYTES } from '../../../../shared/types/remote/mobile-envelope';
import { findApp, type InstalledApp } from '../../apps/installed';
import { STOPPED } from '../../apps/runner/messages';
import { MobileApiError } from '../domain/errors';
import { answeredHeaders, askedHeaders } from './headers';
import { appState } from '.';

/** The app may be silent for this long before and during its answer, unless that is a live feed. */
const QUIET_MS = 60_000;
const NO_BODY = new Set([204, 205, 304]);
const SQUEEZABLE =
  /^(text\/(?!event-stream)|application\/(json|javascript|manifest\+json)|image\/svg)/;
/** A live feed may have nothing to say for as long as it likes. */
const isFeed = ({ headers }: IncomingMessage) =>
  /^text\/event-stream/i.test(headers['content-type'] ?? '');
/** Printable and from the app's root. It goes behind the app's address, so "//name" is a path too. */
const PLAIN_PATH = /^\/[\x21-\x7e]*$/;

export type AppForwarder = (packed: Uint8Array, signal: AbortSignal) => Promise<Response>;
type AppRequest = { head: AppRequestHead; body: Uint8Array };

function readRequest(packed: Uint8Array): AppRequest {
  let request: AppRequest;
  try {
    const { head, body } = unpackHead(packed);
    request = { head: appRequestHeadSchema.parse(head), body };
  } catch {
    throw new MobileApiError(400, 'Invalid mobile request.');
  }
  if (request.body.length > APP_REQUEST_MAX_BYTES)
    throw new MobileApiError(413, 'Request is too large.');
  return request;
}

/** One spelling per path, so the tools address can't be reached by another one. */
const plainPath = (path: string) => path.toLowerCase().replace(/\/+/g, '/').replace(/\/$/, '');

/** Whether a decoded path is the address of the app's tools, or lies under it. */
function isTools({ origin, mcp }: InstalledApp, decoded: string): boolean {
  if (!mcp) return false;
  const tools = plainPath(decodeURIComponent(new URL(origin + mcp.url).pathname));
  const asked = plainPath(decoded);
  return asked === tools || (tools !== '' && asked.startsWith(`${tools}/`));
}

/** The address on the app's own origin that a path from the phone names. */
function appAddress(app: InstalledApp, path: string): URL {
  const refused = new MobileApiError(403, "Your phone can't open that part of the app.");
  let decoded: string;
  try {
    decoded = decodeURIComponent(path.split(/[?#]/, 1)[0]);
  } catch {
    throw refused;
  }
  if (!PLAIN_PATH.test(path) || /\\|(^|\/)\.\.?(\/|$)|\p{Cc}/u.test(decoded)) throw refused;
  const url = new URL(app.origin + path);
  if (url.origin !== app.origin || isTools(app, decoded)) throw refused;
  // Many a server reads "//name/path" as another site's address, and answers for "/path".
  if (!URL.canParse(path, app.origin)) throw refused;
  if (isTools(app, decodeURIComponent(new URL(path, app.origin).pathname))) throw refused;
  return url;
}

function ask(
  url: URL,
  { method, headers }: AppRequestHead,
  body: Uint8Array,
  signal: AbortSignal,
  quietMs: number,
): Promise<IncomingMessage> {
  const send = url.protocol === 'https:' ? requestHttps : requestHttp;
  return new Promise((resolve, reject) => {
    const request = send(url, {
      method,
      headers: {
        ...askedHeaders(headers, method, url.origin),
        ...(body.length > 0 && { 'content-length': body.length }),
      },
      signal,
      timeout: quietMs,
      // Its own connection: one the app has just closed must never be used again.
      agent: false,
    });
    request.once('response', (answer) => {
      if (isFeed(answer)) request.setTimeout(0);
      resolve(answer);
    });
    request.on('timeout', () => request.destroy(new Error('The app went quiet.')));
    request.on('error', reject);
    request.end(body);
  });
}

/** Text the app sends plain is squeezed here, as the phone may be on mobile data. */
function readable(answer: IncomingMessage, head: AppResponseHead, squeeze: boolean): Readable {
  const { headers } = answer;
  const squeezes =
    squeeze &&
    head.status !== 206 &&
    !headers['content-encoding'] &&
    SQUEEZABLE.test(headers['content-type'] ?? '');
  if (squeezes) head.headers.push(['content-encoding', 'gzip']);
  // Flushed as it comes, so a page that fills in bit by bit still does.
  const through = squeezes
    ? createGzip({ flush: constants.Z_SYNC_FLUSH })
    : new PassThrough({ highWaterMark: MOBILE_ENVELOPE_PART_BYTES });
  // A cut-off answer ends the reader with an error, never as if it were whole.
  pipeline(answer, through, () => {});
  return through;
}

async function* packedParts(
  answer: IncomingMessage,
  head: AppResponseHead,
  body: Readable | null,
  { pace, quietMs }: { pace: Pace; quietMs: number },
) {
  const isLive = isFeed(answer);
  let front: AppResponseHead | null = head;
  let sent = 0;
  // The phone lets a feed be quiet once it knows it is one, and its first word may take long.
  if (isLive) {
    await pace.take(0);
    yield packHead(head);
    front = null;
  }
  // SAFETY: neither stream `readable` returns has an encoding set, so each chunk is a Buffer.
  for await (const chunk of (body ?? []) as AsyncIterable<Buffer>) {
    sent += chunk.length;
    if (sent > APP_RESPONSE_MAX_BYTES) throw new Error('The answer is too big.');
    // While the link is what is slow, the app is not the one keeping quiet.
    answer.setTimeout(0);
    await pace.take(chunk.length);
    yield front ? packHead(front, chunk) : new Uint8Array(chunk);
    front = null;
    if (!isLive) answer.setTimeout(quietMs);
  }
  if (!front) return;
  await pace.take(0);
  yield packHead(front);
}

/** Sends one request to one installed app, at its own address and nowhere else, and gives back the
 * app's answer packed for the phone. */
export function createAppForwarder(pace = createPace(), quietMs = QUIET_MS): AppForwarder {
  return async (request, signal) => {
    pace.spent(request.length);
    const { head, body } = readRequest(request);
    const app = findApp(head.id);
    if (app?.origin !== head.origin)
      throw new MobileApiError(404, "That app isn't on your computer anymore.");
    // Another program may have the port of an app that isn't running.
    if (appState(app) !== 'running') throw new MobileApiError(503, STOPPED.notRunning(app.name));
    const url = appAddress(app, head.path);
    const answer = await ask(url, head, body, signal, quietMs).catch(() => {
      throw new MobileApiError(503, `${app.name} didn't answer.`);
    });
    const answered: AppResponseHead = {
      status: answer.statusCode ?? 502,
      headers: answeredHeaders(answer, url),
    };
    if (!fitsHead(answered)) {
      answer.destroy();
      throw new MobileApiError(503, `Your phone can't read what ${app.name} sent.`);
    }
    const empty = head.method === 'HEAD' || NO_BODY.has(answered.status);
    if (empty) answer.resume();
    const squeeze = head.headers.some(
      ([name, value]) => /^accept-encoding$/i.test(name) && /\bgzip\b/.test(value),
    );
    const stream = empty ? null : readable(answer, answered, squeeze);
    const parts = packedParts(answer, answered, stream, { pace, quietMs });
    const next = async (out: ReadableStreamDefaultController<Uint8Array>) => {
      const part = await parts.next();
      if (part.done) out.close();
      else out.enqueue(part.value);
    };
    // Nothing is read ahead, so the app waits while the phone's link is slow.
    const cancel = () => void answer.destroy();
    return new Response(new ReadableStream({ pull: next, cancel }, { highWaterMark: 0 }));
  };
}
