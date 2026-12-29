import { hostname } from 'node:os';
import { TRPCError } from '@trpc/server';
import { type Context, Hono, type HonoRequest } from 'hono';
import { bearerAuth } from 'hono/bearer-auth';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import { secureHeaders } from 'hono/secure-headers';
import { z } from 'zod';
import {
  APP_HEAD_MAX_BYTES,
  APP_PATH,
  APP_REQUEST_MAX_BYTES,
} from '../../../shared/lib/mobile-app-link';
import {
  MOBILE_API_VERSION,
  mobileRequestSchema,
  type MobileRequest,
} from '../../../shared/types/remote/mobile';
import { notificationRegistrationSchema } from '../../../shared/types/remote/notifications';
import type { AppForwarder } from './apps/forward';
import type { MobilePairingStore } from './pairing-store';
import { MobileApiError } from './domain/errors';
import { captureContained } from '../sentry';

export type MobileExecutor = (request: MobileRequest, channelId?: string) => Promise<unknown>;
export type MobileUploader = (input: {
  chatId: string;
  subChatId: string;
  name: string;
  mimeType: string;
  bytes: Uint8Array;
}) => Promise<unknown>;
const ATTACHMENTS_PATH = '/api/attachments';
/** Paths that take raw bytes; everything else on this server is small JSON. */
const RAW_BODY_BYTES = new Map([
  [ATTACHMENTS_PATH, 20 * 1024 * 1024],
  [APP_PATH, APP_HEAD_MAX_BYTES + APP_REQUEST_MAX_BYTES],
]);
/** The most a request to `path` may carry. */
export const bodyMaxBytes = (path: string) => RAW_BODY_BYTES.get(path) ?? 128 * 1024;
/** Set by the channel bridge alone, to the channel a request arrived on. */
export const MOBILE_CHANNEL_HEADER = 'x-frink-channel';
type MobileEnvironment = { Variables: { mobileToken: string } };
const redemptionSchema = z.object({
  code: z.string().min(1).max(200),
  name: z.string().trim().min(1).max(80),
});
const uploadHeadersSchema = z.object({
  chatId: z.string().min(1).max(200),
  subChatId: z.string().min(1).max(200),
  name: z.string().trim().min(1).max(255),
});

function decodeHeader(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  try {
    return decodeURIComponent(value);
  } catch {
    return undefined;
  }
}
const domainErrorStatus = {
  BAD_REQUEST: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  PRECONDITION_FAILED: 409,
  TOO_MANY_REQUESTS: 429,
} as const;

async function readJson(request: HonoRequest): Promise<unknown> {
  try {
    return await request.json();
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new MobileApiError(400, 'Invalid JSON request body.');
    }
    throw error;
  }
}

export function createMobileApp(
  store: MobilePairingStore,
  execute: MobileExecutor,
  upload?: MobileUploader,
  forward?: AppForwarder,
) {
  const app = new Hono<MobileEnvironment>();
  app.use(
    '*',
    secureHeaders({
      contentSecurityPolicy: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
    }),
  );
  app.use('*', async (context, next) => {
    context.header('Cache-Control', 'no-store');
    // Native requests do not send Origin. Reject browser contexts, even on the loopback hop.
    if (context.req.header('Origin'))
      return context.json({ error: 'Use the Frink mobile app.' }, 403);
    if (context.req.method !== 'POST') return context.json({ error: 'Method not allowed.' }, 405);
    if (RAW_BODY_BYTES.has(context.req.path)) return next();
    const mediaType = context.req.header('Content-Type')?.split(';', 1)[0]?.trim().toLowerCase();
    if (mediaType !== 'application/json') {
      return context.json({ error: 'Send an application/json request.' }, 415);
    }
    await next();
  });
  const tooLarge = (context: Context) => context.json({ error: 'Request is too large.' }, 413);
  app.use('*', async (context, next) =>
    bodyLimit({ maxSize: bodyMaxBytes(context.req.path), onError: tooLarge })(context, next),
  );
  app.post('/pair', async (context) => {
    const input = redemptionSchema.parse(await readJson(context.req));
    const credentials = await store.redeem(input.code, input.name);
    return context.json({
      ...credentials,
      machineName: hostname(),
      apiVersion: MOBILE_API_VERSION,
    });
  });
  const auth = bearerAuth<MobileEnvironment>({
    verifyToken: (token, context) => {
      if (!store.authenticate(token)) return false;
      context.set('mobileToken', token);
      return true;
    },
    noAuthenticationHeader: { message: { error: 'Pair this device with Frink first.' } },
    invalidAuthenticationHeader: { message: { error: 'Invalid authorization header.' } },
    invalidToken: {
      message: { error: 'Access expired or was revoked. Pair this device again.' },
    },
  });
  app.use('/api', auth);
  app.use(ATTACHMENTS_PATH, auth);
  app.use(APP_PATH, auth);
  app.use('/api/notifications', auth);
  app.post('/api/notifications', async (context) => {
    const input = notificationRegistrationSchema.parse(await readJson(context.req));
    return context.json({ data: await store.notifications(context.get('mobileToken'), input) });
  });
  app.post('/api', async (context) => {
    const request = mobileRequestSchema.parse(await readJson(context.req));
    if (!store.authenticate(context.get('mobileToken'))) {
      throw new MobileApiError(401, 'Access was revoked. Pair this device again.');
    }
    return context.json({
      data: await execute(request, context.req.header(MOBILE_CHANNEL_HEADER)),
    });
  });
  app.post(ATTACHMENTS_PATH, async (context) => {
    if (!upload) return context.json({ error: 'Not found.' }, 404);
    if (!store.authenticate(context.get('mobileToken'))) {
      throw new MobileApiError(401, 'Access was revoked. Pair this device again.');
    }
    const input = uploadHeadersSchema.parse({
      chatId: context.req.header('X-Frink-Chat'),
      subChatId: context.req.header('X-Frink-Sub-Chat'),
      name: decodeHeader(context.req.header('X-Frink-Filename')),
    });
    const mimeType = context.req.header('Content-Type')?.split(';', 1)[0]?.trim().toLowerCase();
    const bytes = new Uint8Array(await context.req.arrayBuffer());
    return context.json({ data: await upload({ ...input, mimeType: mimeType ?? '', bytes }) });
  });
  app.post(APP_PATH, async (context) => {
    if (!forward) return context.json({ error: 'Not found.' }, 404);
    const packed = new Uint8Array(await context.req.arrayBuffer());
    return forward(packed, context.req.raw.signal);
  });
  app.notFound((context) => context.json({ error: 'Not found.' }, 404));
  app.onError((error, context) => {
    if (error instanceof HTTPException) {
      const response = error.getResponse();
      return context.newResponse(response.body, response);
    }
    if (error instanceof MobileApiError)
      return context.json({ error: error.message }, error.status);
    if (error instanceof z.ZodError) {
      return context.json({ error: 'Invalid request. Check the values and try again.' }, 400);
    }
    if (error instanceof TRPCError && error.code in domainErrorStatus) {
      const status = domainErrorStatus[error.code as keyof typeof domainErrorStatus];
      return context.json({ error: error.message }, status);
    }
    // The phone only sees a generic message, so this is the one place the real fault is reported.
    captureContained(error, { surface: 'mobile-api', stage: context.req.path });
    return context.json(
      { error: 'Frink could not complete this request. Try again from the desktop.' },
      500,
    );
  });
  return app;
}
