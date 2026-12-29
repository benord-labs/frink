import { expect, it } from 'vitest';
import { createServing, portsFor } from './serve';

const APP = { id: 'stockroom', origin: 'http://127.0.0.1:4100', page: '/home' };

it('serves an app on its own port where it can', () => {
  expect(portsFor(APP)).toEqual([4100, 4101, 4102, 0]);
  expect(portsFor({ ...APP, origin: 'http://localhost:65535' })).toEqual([65_535, 0]);
  const online = portsFor({ ...APP, origin: 'https://app.example:4100' });
  expect(online[0]).toBeGreaterThanOrEqual(20_000);
  expect(portsFor({ ...APP, origin: 'https://app.example' })).toEqual(online);
});

const randomBytes = (count: number) => crypto.getRandomValues(new Uint8Array(count));

/** A phone where `taken` ports belong to other apps. */
function phone() {
  const taken = new Set<number>();
  const started: { secret: string; port: number }[] = [];
  const start = async (secret: string, ports: number[]) => {
    const port = ports.find((each) => !taken.has(each));
    if (port === undefined) return null;
    started.push({ secret, port });
    return port;
  };
  const serve = createServing({ start }, APP, randomBytes);
  return { taken, started, serve: (isWanted = true) => serve(() => isWanted) };
}

it('opens at a secret address, and goes on there after a stop', async () => {
  const { started, serve } = phone();
  const url = await serve();
  expect(url).toBe(`http://127.0.0.1:4100/__frink/${started[0].secret}/home`);
  expect(started[0].secret).toMatch(/^[\da-f]{64}$/);
  expect(await serve()).toBe(url);
});

it('never takes the secret along to another port, as the first may be someone else’s now', async () => {
  const { taken, started, serve } = phone();
  await serve();
  taken.add(4100);
  expect(await serve()).toContain('http://127.0.0.1:4101/');
  expect(started[1].secret).not.toBe(started[0].secret);
});

it('says when no port is free', async () => {
  const { taken, serve } = phone();
  for (const port of portsFor(APP)) taken.add(port);
  expect(await serve()).toBeNull();
});

it('starts nothing more once the screen is closed', async () => {
  const { taken, started, serve } = phone();
  await serve();
  taken.add(4100);
  expect(await serve(false)).toBeNull();
  expect(started).toHaveLength(1);
});
