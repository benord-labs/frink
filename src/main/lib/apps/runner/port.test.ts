import { execFileSync } from 'node:child_process';
import { symlinkSync } from 'node:fs';
import { createServer, type Server } from 'node:net';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { readProcessTable } from '../../agent-runner/process-settlement';
import { newFolder } from '../test-app';
import { canConnect, choosePort, originAt, portFreeWithin, portOwner } from './port';

const servers: Server[] = [];

async function listen(port: number, host: string): Promise<void> {
  const server = createServer();
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(port, host, resolve));
}

async function ownGroup(): Promise<number> {
  const table = await readProcessTable();
  return table?.find(({ pid }) => pid === process.pid)?.pgid ?? 0;
}

afterEach(async () => {
  vi.unstubAllEnvs();
  await Promise.all(servers.splice(0).map((server) => new Promise((done) => server.close(done))));
});

it('picks a free port in its own range that no other app has', async () => {
  const port = await choosePort([]);
  expect(port).toBeGreaterThanOrEqual(20_000);
  expect(port).toBeLessThanOrEqual(32_767);
  expect(await portFreeWithin(port, 0)).toBe(true);
  expect(await canConnect(port)).toBe(false);
  expect(await choosePort([{ origin: originAt(port) }])).not.toBe(port);
});

it('knows its own process on 127.0.0.1 from another program there', async () => {
  const port = await choosePort([]);
  await listen(port, '127.0.0.1');
  expect(await canConnect(port)).toBe(true);
  expect(await portFreeWithin(port, 0)).toBe(false);
  expect(await portOwner(await ownGroup(), port)).toBe('ours');
  // The group of the system's first process never listens here.
  expect(await portOwner(1, port)).toBe('not_ours');
});

it('says when the port is open to other devices', async () => {
  const port = await choosePort([]);
  await listen(port, '0.0.0.0');
  expect(await portOwner(await ownGroup(), port)).toBe('open');
});

it('says when lsof is not installed', async () => {
  const group = await ownGroup();
  const bin = newFolder();
  symlinkSync(execFileSync('which', ['ps'], { encoding: 'utf8' }).trim(), join(bin, 'ps'));
  vi.stubEnv('PATH', bin);
  expect(await portOwner(group, 20_000)).toBe('no_lsof');
});
