import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import {
  createServer,
  type IncomingMessage,
  type RequestListener,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';

/** The description file of the first app built for Frink. */
export const STOCKROOM_FILE = {
  version: 1,
  id: 'stockroom',
  name: 'Stockroom',
  description: 'Track what you buy and sell',
  icon: '/icons/icon-192.png',
  page: '/',
  mcp: { url: '/mcp', auth: 'bearer' },
};

const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

export type TestAppOptions = {
  file?: object;
  /** The bearer token its MCP server wants; null for none. */
  token?: string | null;
  /** Replaces the answer for a path. */
  routes?: Record<string, RequestListener>;
  port?: number;
  host?: string;
};

export type TestApp = {
  origin: string;
  /** What each request asked for and the Authorization header it carried. */
  requests: Array<{ path: string; authorization: string | undefined }>;
  close: () => Promise<void>;
};

/** A stateless MCP server as an app would serve it: `list_phones` reads, `sell_phone` does not say. */
async function serveMcp(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const server = new McpServer({ name: 'test-app', version: '1.0.0' });
  const answer = () => ({ content: [{ type: 'text' as const, text: 'iPhone 13, Pixel 8' }] });
  const annotations = { readOnlyHint: true };
  server.registerTool('list_phones', { description: 'Lists phones in stock', annotations }, answer);
  server.registerTool('sell_phone', { description: 'Marks a phone as sold' }, answer);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  response.on('close', () => void server.close());
  await server.connect(transport);
  await transport.handleRequest(request, response);
}

/** A small app on this machine: a description file, an icon, a page and an MCP server. */
export async function startTestApp({
  file = STOCKROOM_FILE,
  token = 'test-app-token',
  routes = {},
  port = 0,
  host = '127.0.0.1',
}: TestAppOptions = {}): Promise<TestApp> {
  const requests: TestApp['requests'] = [];
  const answers = new Map<string, RequestListener>(
    Object.entries({
      '/.well-known/frink-app.json': (_request, response) =>
        response.setHeader('content-type', 'application/json').end(JSON.stringify(file)),
      '/icons/icon-192.png': (_request, response) =>
        response.setHeader('content-type', 'image/png').end(PIXEL),
      '/': (_request, response) =>
        response
          .setHeader('content-type', 'text/html; charset=utf-8')
          .end('<!doctype html><title>Test app</title><h1>Phones in stock</h1>'),
      '/mcp': (request, response) => {
        const allowed = token === null || request.headers.authorization === `Bearer ${token}`;
        if (allowed) void serveMcp(request, response);
        else response.writeHead(401).end('Unauthorized');
      },
      ...routes,
    }),
  );
  const server = createServer((request, response) => {
    const path = request.url ?? '';
    requests.push({ path, authorization: request.headers.authorization });
    // A test that restarts the app at the same address must not meet a kept-alive dead connection.
    response.setHeader('connection', 'close');
    // The MCP transport sends its own keep-alive header, so the connection is ended here too.
    response.once('finish', () => request.socket.end());
    const answer = answers.get(path);
    if (answer) answer(request, response);
    else response.writeHead(404).end();
  });
  await new Promise<void>((resolve) => server.listen(port, host, resolve));
  // SAFETY: a server listening on a TCP port reports its address as an object.
  const { port: boundPort } = server.address() as AddressInfo;
  return {
    origin: `http://127.0.0.1:${boundPort}`,
    requests,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

const NODE = JSON.stringify(process.execPath);

/** The command that runs a script in the app's folder with this Node. */
export const nodeCommand = (script: string): string => `${NODE} ${script}`;

/** The app of a folder: a process that serves its frink-app.json as Frink's protocol asks. It writes
 * its process id and environment to files, and each request it gets to `requests.log`. */
export const SERVER = `
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { startTestApp } from ${JSON.stringify(fileURLToPath(import.meta.url))};
writeFileSync('pid', String(process.pid));
writeFileSync('start-env.json', JSON.stringify(process.env));
const app = await startTestApp({
  file: JSON.parse(readFileSync('frink-app.json', 'utf8')),
  token: process.env.FRINK_APP_TOKEN,
  port: Number(process.env.PORT),
  host: '127.0.0.1',
});
console.log('listening with ' + process.env.FRINK_APP_TOKEN);
`;

type TestFolderOptions = {
  file?: object;
  run?: { setup?: string | null; start?: string };
  /** More files, by name; `server.mjs` replaces the app itself. */
  files?: Record<string, string>;
};

/** Writes the app's file again, with other commands or another description. */
export function writeAppFile(
  folder: string,
  { file = STOCKROOM_FILE, run }: TestFolderOptions,
): void {
  const commands = { start: nodeCommand('server.mjs'), ...run };
  writeFileSync(join(folder, 'frink-app.json'), JSON.stringify({ ...file, run: commands }));
}

/** A new folder in the test file's own Frink home, which is deleted with it. */
export function newFolder(): string {
  return realpathSync(mkdtempSync(join(process.env.FRINK_HOME ?? tmpdir(), 'app-')));
}

/** An app in a new folder of its own, which Frink can add and run. */
export function makeAppFolder(options: TestFolderOptions = {}): string {
  const folder = newFolder();
  writeAppFile(folder, options);
  const files = { 'server.mjs': SERVER, ...options.files };
  for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text);
  return folder;
}
