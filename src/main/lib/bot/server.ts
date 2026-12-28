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
import { BotRefusal, jobRequestJson, requestJob } from './requests';
import { cancelJob } from './runner';
import { type BotJobRow, getJob, readPaused } from './store';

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

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    // SAFETY: a request without an encoding set yields buffers.
    const part = chunk as Buffer;
    size += part.length;
    if (size <= MAX_BODY_BYTES) chunks.push(part);
  }
  // Read to its end first: a request left half read is cut off, and the app never hears why.
  if (size > MAX_BODY_BYTES) throw new BotRefusal(400, 'The request is too large.');
  return Buffer.concat(chunks).toString('utf8');
}

async function readRequest<T>(request: IncomingMessage, schema: z.ZodType<T>): Promise<T> {
  const parsed = schema.safeParse(await readBody(request));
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

async function answer(request: IncomingMessage, appId: string): Promise<Answer> {
  const [, root, id, action, ...rest] = (request.url ?? '').split('?')[0].split('/');
  if (request.method === 'GET' && root === 'setting' && id === undefined) return setting(appId);
  if (request.method === 'POST' && root === 'news' && id === undefined) {
    const news = tellNews(appId, await readRequest(request, newsJson));
    return { status: 202, body: { id: news.id } };
  }
  const route = root === 'jobs' && rest.length === 0 ? request.method : undefined;
  if (route === 'POST' && id === undefined) {
    const job = await requestJob(appId, await readRequest(request, jobRequestJson));
    return { status: 202, body: { id: job.id } };
  }
  if (route === 'GET' && id && action === undefined) return report(ownJob(appId, id));
  if (route === 'POST' && id && action === 'cancel') {
    cancelJob(ownJob(appId, id).id);
    return report(ownJob(appId, id));
  }
  throw new BotRefusal(404, 'There is nothing at this address.');
}

async function handle(server: Server, request: IncomingMessage): Promise<Answer> {
  if (!isLocalMcpCaller(request.headers, server.address())) {
    return { status: 403, body: { error: 'Only programs on this computer may ask.' } };
  }
  const token = /^Bearer (.+)$/.exec(request.headers.authorization ?? '')?.[1];
  const appId = token === undefined ? null : appOfToken(token);
  if (appId === null) return { status: 401, body: { error: 'Send FRINK_APP_TOKEN as a bearer.' } };
  try {
    return await answer(request, appId);
  } catch (error) {
    if (error instanceof BotRefusal) {
      return { status: error.status, body: { error: error.message } };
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
      void handle(server, request).then((sent) => {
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
