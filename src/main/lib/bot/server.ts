import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import log from 'electron-log';
import { z } from 'zod';
import { findApp } from '../apps/installed';
import { appOfToken } from '../apps/runner';
import { isLocalMcpCaller } from '../browser/safety/local-caller';
import { captureContained } from '../sentry';
import { botHost } from './host';
import { newsJson, tellNews } from './news';
import { READ_BODY_MAX_BYTES, readForApp, readJson } from './read';
import { BotRefusal, jobRequestJson, requestJob } from './requests';
import { cancelJob } from './runner';
import { type BotJobRow, getJob, readPaused } from './store';

const NOTHING_HERE = 'There is nothing at this address.';
const MAX_BODY_BYTES = 256 * 1024;

type Answer = { status: number; body: object };

function report({ id, state, summary, question, ask }: BotJobRow): Answer {
  return { status: 200, body: { id, state, summary, question, ask } };
}

/** What the owner chose for the app, so it need not ask for a job to find out. */
function setting(appId: string): Answer {
  const mode = findApp(appId)?.local?.bot?.mode ?? 'off';
  return { status: 200, body: { mode, paused: readPaused(botHost.getDatabase()) } };
}

async function readBody(request: IncomingMessage, maxBytes: number): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    // SAFETY: a request without an encoding set yields buffers.
    const part = chunk as Buffer;
    size += part.length;
    if (size <= maxBytes) chunks.push(part);
  }
  // Read to its end first: a request left half read is cut off, and the app never hears why.
  if (size > maxBytes) throw new BotRefusal(400, 'The request is too large.');
  return Buffer.concat(chunks).toString('utf8');
}

async function readRequest<T>(
  request: IncomingMessage,
  schema: z.ZodType<T>,
  maxBytes = MAX_BODY_BYTES,
): Promise<T> {
  const parsed = schema.safeParse(await readBody(request, maxBytes));
  if (!parsed.success) throw new BotRefusal(400, z.prettifyError(parsed.error));
  return parsed.data;
}

/** The app's own job; another app's is as good as missing. */
function ownJob(appId: string, id: string): BotJobRow {
  const job = getJob(botHost.getDatabase(), id);
  if (!job || job.sourceKind !== 'app' || job.sourceId !== appId) {
    throw new BotRefusal(404, 'There is no such job.');
  }
  return job;
}

async function answerOnJobs(
  request: IncomingMessage,
  appId: string,
  [id, action, ...rest]: string[],
): Promise<Answer> {
  const method = rest.length === 0 ? request.method : undefined;
  if (method === 'POST' && id === undefined) {
    const job = await requestJob(appId, await readRequest(request, jobRequestJson));
    return { status: 202, body: { id: job.id } };
  }
  if (method === 'GET' && id && action === undefined) return report(ownJob(appId, id));
  if (method === 'POST' && id && action === 'cancel') {
    cancelJob(ownJob(appId, id).id);
    return report(ownJob(appId, id));
  }
  throw new BotRefusal(404, NOTHING_HERE);
}

async function answer(request: IncomingMessage, appId: string, gone: AbortSignal): Promise<Answer> {
  const [, root, ...rest] = (request.url ?? '').split('?')[0].split('/');
  if (root === 'jobs') return answerOnJobs(request, appId, rest);
  switch (rest.length === 0 && `${request.method} ${root}`) {
    case 'GET setting':
      return setting(appId);
    case 'POST news': {
      const news = tellNews(appId, await readRequest(request, newsJson));
      return { status: 202, body: { id: news.id } };
    }
    case 'POST read': {
      const read = await readRequest(request, readJson, READ_BODY_MAX_BYTES);
      return { status: 200, body: await readForApp(appId, read, gone) };
    }
    default:
      throw new BotRefusal(404, NOTHING_HERE);
  }
}

async function handle(
  server: Server,
  request: IncomingMessage,
  gone: AbortSignal,
): Promise<Answer> {
  if (!isLocalMcpCaller(request.headers, server.address())) {
    return { status: 403, body: { error: 'Only programs on this computer may ask.' } };
  }
  const token = /^Bearer (.+)$/.exec(request.headers.authorization ?? '')?.[1];
  const appId = token === undefined ? null : appOfToken(token);
  if (appId === null) return { status: 401, body: { error: 'Send FRINK_APP_TOKEN as a bearer.' } };
  try {
    return await answer(request, appId, gone);
  } catch (error) {
    if (error instanceof BotRefusal) {
      const { status, message, retryAfterMs } = error;
      return { status, body: { error: message, ...(retryAfterMs && { retryAfterMs }) } };
    }
    log.error('[bot] a request failed', error);
    captureContained(error, { surface: 'bot', stage: 'request' });
    return { status: 500, body: { error: 'Frink could not do that. Try again.' } };
  }
}

function reply(response: ServerResponse, { status, body }: Answer): void {
  response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
}

export type BotServer = { url: string; close: () => void };

/** The address the apps Frink runs ask the bot at, on this computer only. */
export function startBotServer(): Promise<BotServer> {
  return new Promise((resolve, reject) => {
    const server = createServer((request, response) => {
      const gone = new AbortController();
      response.once('close', () => gone.abort(new BotRefusal(502, 'Nobody waits for the answer.')));
      void handle(server, request, gone.signal).then((sent) => {
        reply(response, sent);
        // The rest of a body nobody read.
        request.resume();
      });
    });
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      // SAFETY: a server listening on a port, as this one is by now, has an address with one.
      const { port } = server.address() as AddressInfo;
      resolve({
        url: `http://127.0.0.1:${port}`,
        close: () => {
          server.close();
          server.closeAllConnections();
        },
      });
    });
  });
}
