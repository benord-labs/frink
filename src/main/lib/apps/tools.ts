import { randomBytes } from 'node:crypto';
import { TRPCError } from '@trpc/server';
import log from 'electron-log';
import { toOrigin } from '../../../shared/lib/browser/origin';
import type { AppDescription, AppToolsState } from '../../../shared/types/apps';
import {
  type FrinkMcpCredentials,
  type FrinkMcpServerConfig,
  getMcpCredentials,
  hasMcpCredentials,
  readMcpCredentials,
  removeMcpCredentials,
  setGlobalMcpServer,
  setMcpCredentials,
} from '../mcp';
import { readMcpConfig, updateMcpConfigAtomic } from '../mcp/config';
import { markAppServerDown, markAppServerUp } from '../mcp/running-app-servers';
import { fetchMcpToolDescriptors } from '../mcp/tools-probe';
import { appHost } from './host';
import { appUrl, findApp, type InstalledApp } from './installed';

type ToolRecords = {
  servers: Record<string, FrinkMcpServerConfig>;
  credentials: Record<string, FrinkMcpCredentials>;
};

/** The MCP server name chats and Flows see the app's tools under. */
const serverName = (id: string): string => `app_${id}`;

const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

/** Every saved server, also one of an app that is down and so not offered to chats. */
async function savedServers(): Promise<Record<string, FrinkMcpServerConfig>> {
  return (await readMcpConfig()).servers;
}

/** An unreadable credential store counts as no tokens, so the app tabs still load. */
async function readToolRecords(): Promise<ToolRecords> {
  const [servers, credentials] = await Promise.all([
    savedServers(),
    readMcpCredentials()
      .then((file) => file.servers ?? {})
      .catch(() => {
        log.warn('[apps] tool credentials could not be read');
        return {};
      }),
  ]);
  return { servers, credentials };
}

/** The app's own server. One left by the same id at another origin does not count, so its token
 * is never sent to this app. */
function ownServer(app: AppDescription, records: ToolRecords): FrinkMcpServerConfig | null {
  const server = records.servers[serverName(app.id)];
  return server?.managedBy === 'app' && toOrigin(server.url ?? '') === app.origin ? server : null;
}

function toolsOf(app: InstalledApp, records: ToolRecords): AppToolsState {
  if (!app.mcp) return 'none';
  const server = ownServer(app, records);
  const enabled = server && server.enabled !== false ? 'on' : 'off';
  if (app.local) return enabled;
  const hasToken = !!server && !!records.credentials[serverName(app.id)]?.headers?.Authorization;
  return app.mcp.auth === 'bearer' && !hasToken ? 'needs_token' : enabled;
}

export async function toolsStates(apps: InstalledApp[]): Promise<AppToolsState[]> {
  const records = await readToolRecords();
  return apps.map((app) => toolsOf(app, records));
}

/** The user may have a server of their own under this name; it is never replaced. */
export async function assertServerNameFree(app: InstalledApp): Promise<void> {
  // An app Frink runs always has a token, which is stored under the same name.
  if (!app.mcp && !app.local) return;
  const server = (await savedServers())[serverName(app.id)];
  if (server && server.managedBy !== 'app') {
    throw new TRPCError({
      code: 'CONFLICT',
      message: "Another tool server is already using this app's name.",
    });
  }
}

/** The pasted token, once the app has listed its tools with it; undefined when none was typed or
 * the app takes none. No error repeats the token. */
export async function checkToken(
  app: AppDescription,
  typed: string | undefined,
): Promise<string | undefined> {
  if (app.mcp?.auth !== 'bearer' || typed === undefined) return undefined;
  const token = typed.trim();
  if (!/^[\x21-\x7e]+$/.test(token)) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: "That token doesn't look right. Copy it again from the app's settings.",
    });
  }
  const url = appUrl(app.origin, app.mcp.url);
  const listed = await fetchMcpToolDescriptors(url, bearer(token), serverName(app.id));
  if (!listed.ok) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message:
        "We couldn't connect to the app's tools with that token. Check it and try again, or skip it for now.",
    });
  }
  return token;
}

async function dropToken(name: string): Promise<void> {
  if (await hasMcpCredentials(name)) await removeMcpCredentials(name);
}

function canReadCredentials(): Promise<boolean> {
  return readMcpCredentials().then(
    () => true,
    () => false,
  );
}

/** A new token for an app Frink runs. Anything stored under the app's name before is replaced. */
export async function makeToken(id: string): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await setMcpCredentials(serverName(id), { headers: bearer(token) });
  return token;
}

/** The token of an app Frink runs, made again when Settings deleted it. Throws when the credential
 * store cannot be read. */
export async function readToken(id: string): Promise<string> {
  const header = (await getMcpCredentials(serverName(id)))?.headers?.Authorization;
  return header?.replace(/^Bearer /, '') || makeToken(id);
}

/** Offers the app's tools from now on: Frink started what answers at its address. */
export function markToolsUp(app: AppDescription): void {
  if (app.mcp) markAppServerUp(serverName(app.id), appUrl(app.origin, app.mcp.url));
}

/** Stops offering them, also to chats that kept a connection. */
export function markToolsDown(id: string): void {
  markAppServerDown(serverName(id));
  appHost.retireRetainedSessions('mcp-config-change');
}

/** Drops the token of an app Frink ran, even when it never got a server; one of the user's own
 * under that name stays, as does one in a store that cannot be read. */
export async function dropLocalToken(id: string): Promise<void> {
  const name = serverName(id);
  const server = (await savedServers())[name];
  if (server && server.managedBy !== 'app') return;
  if (await canReadCredentials()) await dropToken(name);
}

/** Removes the server and token Frink made for an app, never one the user added themselves. With
 * `leaveUnreadable`, a token in a credential store that cannot be read stays; true when one did. */
export async function removeTools(id: string, leaveUnreadable = false): Promise<boolean> {
  const name = serverName(id);
  const server = (await savedServers())[name];
  if (server?.managedBy !== 'app') return false;
  const hasToken = server.authType !== 'none';
  const tokenLeft = hasToken && leaveUnreadable && !(await canReadCredentials());
  // The token first: if that fails the server still marks it as the app's, so a retry finds it.
  if (hasToken && !tokenLeft) await dropToken(name);
  await updateMcpConfigAtomic((config) => {
    delete config.servers[name];
    return config;
  });
  appHost.retireRetainedSessions('mcp-config-change');
  return tokenLeft;
}

/** Turns the app's tools on with a checked or stored token; without either it gets no server. With
 * `keepOff`, tools the user turned off stay off. */
export async function setUpTools(
  app: InstalledApp,
  token?: string,
  keepOff = false,
): Promise<void> {
  const name = serverName(app.id);
  const [tools] = await toolsStates([app]);
  const needsToken = tools === 'needs_token';
  try {
    // Also clears what the same id left behind at another address, so no old token stays under it.
    if (!app.mcp || needsToken) await removeTools(app.id);
    if (!app.mcp || (needsToken && !token)) return;
    const server: FrinkMcpServerConfig = {
      name: app.name,
      description: app.description,
      type: 'custom',
      authType: app.mcp.auth,
      command: '',
      url: appUrl(app.origin, app.mcp.url),
      enabled: !(keepOff && (await savedServers())[name]?.enabled === false),
      managedBy: 'app',
      ...(app.local && { whileRunning: true }),
    };
    if (token) {
      // Off until its token is stored: setup cut short leaves a server Remove finds, never a token
      // on its own.
      if (needsToken) await setGlobalMcpServer(name, { ...server, enabled: false });
      await setMcpCredentials(name, { headers: bearer(token) });
    } else if (app.mcp.auth === 'none') await dropToken(name);
    await setGlobalMcpServer(name, server);
  } catch {
    log.warn('[apps] tool setup failed');
    throw new TRPCError({
      code: 'INTERNAL_SERVER_ERROR',
      message: "We couldn't set up the app's tools. Try again.",
    });
  }
  appHost.retireRetainedSessions('mcp-config-change');
}

/** `adds`: what it changes can be undone and stays in the app. A tool that says nothing is in neither. */
export type ToolMarks = { reads: string[]; adds: string[] };

/** What the app's tools say of themselves; nothing while it does not answer. */
export async function toolMarks(id: string): Promise<ToolMarks> {
  const app = findApp(id);
  if (!app?.mcp) return { reads: [], adds: [] };
  const headers = (await getMcpCredentials(serverName(id)))?.headers;
  const url = appUrl(app.origin, app.mcp.url);
  const listed = await fetchMcpToolDescriptors(url, headers, serverName(id));
  if (!listed.ok) return { reads: [], adds: [] };
  const named = (tools: typeof listed.tools) => tools.map(({ name }) => name);
  return {
    reads: named(listed.tools.filter(({ annotations }) => annotations?.readOnlyHint)),
    adds: named(
      listed.tools.filter(
        ({ annotations }) =>
          annotations?.destructiveHint === false && annotations.openWorldHint !== true,
      ),
    ),
  };
}

export const readOnlyTools = async (id: string): Promise<string[]> => (await toolMarks(id)).reads;
