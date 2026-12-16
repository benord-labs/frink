import type { DevServerTarget } from '../../../../shared/types/browser';
import { getDatabase } from '../../db';
import { listClaimedPaths } from '../../db/repos/projects';
import { watchDevServers } from '../../terminal/port-manager';

/** Streams the dev servers running for a folder; returns the unsubscribe. */
export type DevServerWatch = (
  chatPath: string,
  onServers: (servers: DevServerTarget[]) => void,
) => () => void;

const watchChatServers: DevServerWatch = (chatPath, onServers) =>
  watchDevServers(chatPath, onServers, undefined, (roots) =>
    listClaimedPaths(getDatabase(), roots),
  );

// The first port scan takes a moment when nothing else is watching; an empty list may not be final.
const FIRST_SCAN_WAIT_MS = 1_500;

/** The dev servers running in this chat's folder: as soon as one shows up, or what is known after
 * the first scan had time to finish. */
export function listDevServers(
  chatPath: string,
  watch: DevServerWatch = watchChatServers,
  waitMs = FIRST_SCAN_WAIT_MS,
): Promise<DevServerTarget[]> {
  return new Promise((resolve) => {
    let latest: DevServerTarget[] = [];
    let stop: (() => void) | null = null;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      stop?.();
      resolve(latest);
    };
    const timer = setTimeout(finish, waitMs);
    stop = watch(chatPath, (servers) => {
      latest = servers;
      if (servers.length > 0) finish();
    });
    if (done) stop();
  });
}

export type DevServerChoice = { ok: true; url: string } | { ok: false; message: string };

function serverList(servers: readonly DevServerTarget[]): string {
  return servers.map((server) => `:${server.port} (${server.label})`).join(', ');
}

function runningList(servers: readonly DevServerTarget[]): string {
  return servers.length ? ` Running: ${serverList(servers)}.` : ' None is running.';
}

/** The servers `text` names: by port, else by whole label, else by part of a label. */
function namedServers(servers: readonly DevServerTarget[], text: string): DevServerTarget[] {
  const byPort = servers.filter((server) => String(server.port) === text);
  if (byPort.length) return byPort;
  const byLabel = servers.filter((server) => server.label.toLowerCase() === text);
  if (byLabel.length) return byLabel;
  return servers.filter((server) => server.label.toLowerCase().includes(text));
}

function isPort(text: string): boolean {
  return /^\d{1,5}$/.test(text) && Number(text) >= 1 && Number(text) <= 65_535;
}

/** Which server browser_open means: a port, a name, or the only one running. */
export function chooseDevServer(
  servers: readonly DevServerTarget[],
  wanted: number | string | undefined,
): DevServerChoice {
  if (wanted === undefined) {
    if (servers.length === 1) return { ok: true, url: servers[0].url };
    if (servers.length === 0) {
      return {
        ok: false,
        message:
          "No dev server is running in this chat's folder. Start one (for example `npm run dev`), or pass url.",
      };
    }
    return {
      ok: false,
      message: `Several dev servers are running: ${serverList(servers)}. Pass devServer with the port or name.`,
    };
  }
  const text = String(wanted).trim().toLowerCase().replace(/^:/, '');
  if (!text) {
    return { ok: false, message: `Pass devServer as a port or a name.${runningList(servers)}` };
  }
  const named = namedServers(servers, text);
  if (named.length === 1) return { ok: true, url: named[0].url };
  if (named.length > 1) {
    return {
      ok: false,
      message: `${JSON.stringify(wanted)} matches several dev servers: ${serverList(named)}. Pass devServer with the port.`,
    };
  }
  // A port that is not listed may still be serving, from another folder; local pages are free.
  if (isPort(text)) return { ok: true, url: `http://localhost:${text}/` };
  return {
    ok: false,
    message: `No dev server called ${JSON.stringify(wanted)}.${runningList(servers)}`,
  };
}
