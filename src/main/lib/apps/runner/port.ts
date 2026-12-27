import { randomInt } from 'node:crypto';
import { connect, createServer } from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { readProcessTable } from '../../agent-runner/process-settlement';
import { listenAddresses } from '../../terminal/port-scanner';

const HOST = '127.0.0.1';
/** Below the ports systems hand out by themselves, so a kept port is rarely taken. */
const PORTS = { min: 20_000, max: 32_767 };
const PICK_TRIES = 50;
const CONNECT_TIMEOUT_MS = 1_000;
const FREE_POLL_MS = 100;

export function portOf(origin: string): number {
  return Number(new URL(origin).port);
}

export function originAt(port: number): string {
  return `http://${HOST}:${port}`;
}

function isPortFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer();
    server.once('error', () => resolve(false));
    server.listen(port, HOST, () => server.close(() => resolve(true)));
  });
}

/** Waits up to `withinMs` for the port to be free. */
export async function portFreeWithin(port: number, withinMs: number): Promise<boolean> {
  const deadline = Date.now() + withinMs;
  while (!(await isPortFree(port))) {
    if (Date.now() >= deadline) return false;
    await sleep(FREE_POLL_MS);
  }
  return true;
}

/** A free port none of these apps uses. */
export async function choosePort(apps: Array<{ origin: string }>): Promise<number> {
  const taken = new Set(apps.map(({ origin }) => portOf(origin)));
  for (let tries = 0; tries < PICK_TRIES; tries++) {
    const port = randomInt(PORTS.min, PORTS.max + 1);
    if (!taken.has(port) && (await isPortFree(port))) return port;
  }
  throw new Error('No free port');
}

/** Whether anything accepts a connection on the port. Nothing is sent to it. */
export function canConnect(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ port, host: HOST, timeout: CONNECT_TIMEOUT_MS });
    const settle = (connected: boolean) => {
      socket.destroy();
      resolve(connected);
    };
    socket.once('connect', () => settle(true));
    socket.once('timeout', () => settle(false));
    socket.on('error', () => settle(false));
  });
}

/** `ours`: the process group listens on 127.0.0.1. `open`: it also listens beyond this computer.
 * `not_ours`: it does not listen on the port, so whatever answers there is another program. */
export type PortOwner = 'ours' | 'open' | 'not_ours' | 'no_lsof';

export async function portOwner(group: number, port: number): Promise<PortOwner> {
  const table = (await readProcessTable()) ?? [];
  const pids = table.filter(({ pgid }) => pgid === group).map(({ pid }) => pid);
  const addresses = await listenAddresses(pids, port);
  if (addresses === null) return 'no_lsof';
  if (addresses.some((address) => address !== '::1' && !address.startsWith('127.'))) return 'open';
  return addresses.includes(HOST) ? 'ours' : 'not_ours';
}
