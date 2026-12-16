import { app, powerMonitor } from 'electron';
import log from 'electron-log';
import { getGlobalMcpServers, onMcpCredentialsWritten, readMcpCredentials } from '../../config';
import type { FrinkMcpCredentials, FrinkMcpCredentialsFile, FrinkMcpServerConfig } from '../../types';
import { refreshNearExpiryOAuth } from '../resolve-frink-servers';

/** How long before expiry a token is refreshed: ahead of the 5-minute window every chat start checks. */
const REFRESH_LEAD_MS = 10 * 60_000;
/** A minute of slack, so a timer that fires a little early still finds the token due. */
const KEEPER_WINDOW_MS = REFRESH_LEAD_MS + 60_000;
const MIN_DELAY_MS = 30_000;
/** Node runs any delay above 2^31-1 ms at once; a day stays inside it, then plans again. */
const MAX_DELAY_MS = 24 * 60 * 60_000;
const RETRY_BASE_MS = 60_000;
const RETRY_MAX_MS = 30 * 60_000;

type OAuth = NonNullable<FrinkMcpCredentials['oauth']>;
type Renewable = FrinkMcpCredentials & { oauth: OAuth & { expiresAt: number } };

export type OAuthKeeperDeps = {
  readCredentials: () => Promise<FrinkMcpCredentialsFile>;
  readServers: () => Promise<Record<string, FrinkMcpServerConfig>>;
  refresh: (
    name: string,
    config: FrinkMcpServerConfig,
    credentials: FrinkMcpCredentials,
    windowMs: number,
  ) => Promise<FrinkMcpCredentials | undefined>;
};

type PowerEvents = {
  on(event: 'resume' | 'unlock-screen', listener: () => void): unknown;
  off(event: 'resume' | 'unlock-screen', listener: () => void): unknown;
};

type QuitEvents = {
  once(event: 'will-quit', listener: () => void): unknown;
  off(event: 'will-quit', listener: () => void): unknown;
};

/** A token that expires and can be renewed without the user; a refused grant never qualifies. */
function isRenewable(credentials: FrinkMcpCredentials | undefined): credentials is Renewable {
  const oauth = credentials?.oauth;
  return (
    !!oauth?.accessToken &&
    !!oauth.refreshToken &&
    !!oauth.clientId &&
    !oauth.reauthRequired &&
    oauth.expiresAt !== undefined
  );
}

function clampDelay(ms: number): number {
  return Math.min(Math.max(ms, MIN_DELAY_MS), MAX_DELAY_MS);
}

/** What a fired timer does: nothing for a server gone, disabled or no longer renewable; otherwise
 * refresh the token when it is due, or plan again when a day-capped timer fired before that. */
function stepFor(
  credentials: FrinkMcpCredentials | undefined,
  config: FrinkMcpServerConfig | undefined,
  now: number,
): { credentials: Renewable; config: FrinkMcpServerConfig; due: boolean } | null {
  if (!config?.url || config.enabled === false || !isRenewable(credentials)) return null;
  return { credentials, config, due: credentials.oauth.expiresAt - KEEPER_WINDOW_MS <= now };
}

/** A refresh settled the token when it minted a new one or flagged the grant as refused. */
function isSettled(result: FrinkMcpCredentials | undefined, before: Renewable): boolean {
  const oauth = result?.oauth;
  return oauth?.accessToken !== before.oauth.accessToken || !!oauth.reauthRequired;
}

/** One timer per renewable Frink OAuth credential, refreshing it before a chat needs it. A refresh
 * writes the credential, and that write plans the next timer. */
export function createOAuthKeeper(deps: OAuthKeeperDeps) {
  const timers = new Map<string, { timer: ReturnType<typeof setTimeout>; expiresAt: number }>();
  const failures = new Map<string, number>();
  let stopped = false;

  const cancel = (name: string) => {
    clearTimeout(timers.get(name)?.timer);
    timers.delete(name);
  };

  const arm = (name: string, expiresAt: number, delayMs: number) => {
    cancel(name);
    const timer = setTimeout(() => {
      timers.delete(name);
      fire(name).catch(() => retryLater(name, expiresAt));
    }, clampDelay(delayMs));
    timer.unref();
    timers.set(name, { timer, expiresAt });
  };

  /** An outage backs off from a minute to half an hour; the token's own expiry does not reset it. */
  const retryLater = (name: string, expiresAt: number) => {
    if (stopped) return;
    const attempt = (failures.get(name) ?? 0) + 1;
    failures.set(name, attempt);
    log.warn(`[mcp-oauth-keeper] "${name}" refresh failed; retry ${attempt} scheduled`);
    arm(name, expiresAt, Math.min(RETRY_BASE_MS * 2 ** (attempt - 1), RETRY_MAX_MS));
  };

  async function fire(name: string): Promise<void> {
    const [file, servers] = await Promise.all([deps.readCredentials(), deps.readServers()]);
    const step = stepFor(file.servers[name], servers[name], Date.now());
    if (stopped || !step) return;
    const { expiresAt } = step.credentials.oauth;
    if (!step.due) {
      arm(name, expiresAt, expiresAt - REFRESH_LEAD_MS - Date.now());
      return;
    }
    const result = await deps.refresh(name, step.config, step.credentials, KEEPER_WINDOW_MS);
    if (isSettled(result, step.credentials)) failures.delete(name);
    else retryLater(name, expiresAt);
  }

  /** Plans every renewable credential whose expiry changed and drops the ones that went away. */
  function plan(file: FrinkMcpCredentialsFile): void {
    if (stopped) return;
    for (const name of timers.keys()) if (!isRenewable(file.servers[name])) cancel(name);
    for (const [name, credentials] of Object.entries(file.servers)) {
      if (!isRenewable(credentials)) continue;
      const { expiresAt } = credentials.oauth;
      if (timers.get(name)?.expiresAt === expiresAt) continue;
      failures.delete(name);
      arm(name, expiresAt, expiresAt - REFRESH_LEAD_MS - Date.now());
    }
  }

  /** Timers stall while the machine sleeps, so a wake plans every credential afresh. */
  async function replan(): Promise<void> {
    for (const name of [...timers.keys()]) cancel(name);
    failures.clear();
    plan(await deps.readCredentials());
  }

  function stop(): void {
    stopped = true;
    for (const name of [...timers.keys()]) cancel(name);
  }

  return { plan, replan, stop, scheduled: () => [...timers.keys()] };
}

let running: (() => void) | null = null;

const defaultDeps: OAuthKeeperDeps = {
  readCredentials: readMcpCredentials,
  readServers: getGlobalMcpServers,
  refresh: refreshNearExpiryOAuth,
};

/** Starts keeping chat MCP sign-ins fresh in the background, until the app quits. */
export function startMcpOAuthKeeper(
  deps: OAuthKeeperDeps = defaultDeps,
  power: PowerEvents = powerMonitor,
  quit: QuitEvents = app,
): ReturnType<typeof createOAuthKeeper> {
  stopMcpOAuthKeeper();
  const keeper = createOAuthKeeper(deps);
  const replan = () => {
    keeper.replan().catch(() => log.warn('[mcp-oauth-keeper] could not read MCP credentials'));
  };
  const unsubscribe = onMcpCredentialsWritten(keeper.plan);
  power.on('resume', replan);
  power.on('unlock-screen', replan);
  quit.once('will-quit', stopMcpOAuthKeeper);
  replan();
  running = () => {
    keeper.stop();
    unsubscribe();
    power.off('resume', replan);
    power.off('unlock-screen', replan);
    quit.off('will-quit', stopMcpOAuthKeeper);
  };
  return keeper;
}

export function stopMcpOAuthKeeper(): void {
  running?.();
  running = null;
}
