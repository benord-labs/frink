import { z } from 'zod';
import { isLoopbackHost } from '../browser/origin';

/** Carries one request to one of the owner's apps. A phone uses it only when the overview lists apps:
 * an older computer drops the whole channel on a path it doesn't know. */
export const APP_PATH = '/api/app';
/** The most an app may be sent, or may answer, in one request. */
export const APP_REQUEST_MAX_BYTES = 20 * 1024 * 1024;
export const APP_RESPONSE_MAX_BYTES = 32 * 1024 * 1024;
export const APP_HEAD_MAX_BYTES = 64 * 1024;

const headers = z.array(z.tuple([z.string().max(100), z.string().max(16 * 1024)])).max(100);
export const appRequestHeadSchema = z.strictObject({
  id: z.string().min(1).max(64),
  /** The app's address as the phone knows it, so another app that took over the id gets nothing. */
  origin: z.string().max(2048),
  method: z.enum(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']),
  /** Path and query on the app's own address. */
  path: z.string().max(8 * 1024),
  headers,
});
export const appResponseHeadSchema = z.object({
  status: z.number().int().min(200).max(599),
  headers,
});
/** What Frink itself answers when it can't pass a request on; an app's own answer has a head. */
export const appRefusalSchema = z.object({ error: z.string() });
/** Whether `url` is the app at `origin`. A local app may call itself localhost or 127.0.0.1. */
export function isAppAddress(url: URL, origin: string): boolean {
  const app = new URL(origin);
  return (
    url.origin === app.origin ||
    (url.protocol === app.protocol &&
      url.port === app.port &&
      isLoopbackHost(url.hostname) &&
      isLoopbackHost(app.hostname))
  );
}

export type AppRequestHead = z.infer<typeof appRequestHeadSchema>;
export type AppResponseHead = z.infer<typeof appResponseHeadSchema>;

/** Whether a phone takes this head; one it can't read would cost it the whole channel. Leaves room for
 * a header added after. */
export const fitsHead = (head: AppResponseHead) =>
  appResponseHeadSchema.safeParse(head).success &&
  packHead(head).length < APP_HEAD_MAX_BYTES - 1024;

/** The head is one line of JSON in front of the raw body. */
export function packHead(
  head: AppRequestHead | AppResponseHead,
  body: Uint8Array = new Uint8Array(),
): Uint8Array<ArrayBuffer> {
  const line = new TextEncoder().encode(`${JSON.stringify(head)}\n`);
  const packed = new Uint8Array(line.length + body.length);
  packed.set(line);
  packed.set(body, line.length);
  return packed;
}

/** The head still has to be parsed by the schema of the side that reads it. */
type Unpacked = { head: unknown; body: Uint8Array };

/** Splits what `packHead` made. Throws when there is no whole head at the front. */
export function unpackHead(packed: Uint8Array): Unpacked {
  const end = packed.subarray(0, APP_HEAD_MAX_BYTES).indexOf(10);
  if (end < 0) throw new Error('No head.');
  return {
    head: JSON.parse(new TextDecoder().decode(packed.subarray(0, end))),
    body: packed.subarray(end + 1),
  };
}
