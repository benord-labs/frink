import { isLoopbackHost } from '@frink/shared/lib/browser/origin';
import type { MobileApp } from '@frink/shared/types/remote/mobile-app';
import type { AppServer } from '../../../modules/app-server';

const hex = (bytes: Uint8Array) =>
  [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');

/** The app's own port first, so its links to itself keep working, and the same ones each time, so
 * what its pages saved on this phone is there again. */
export function portsFor({ id, origin }: Pick<MobileApp, 'id' | 'origin'>): number[] {
  const { hostname, port } = new URL(origin);
  const hash = [...id].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) % 12_000, 0);
  const first = port && isLoopbackHost(hostname) ? Number(port) : 20_000 + hash;
  return [first, first + 1, first + 2, 0].filter((each) => each < 65_536);
}

/** Starts the server for `app`, and again after it was stopped, and says where the page is; null when
 * no port is free. Nothing more is tried once `isWanted` says no: the server was stopped meanwhile. */
export function createServing(
  server: Pick<AppServer, 'start'>,
  app: Pick<MobileApp, 'id' | 'origin' | 'page'>,
  randomBytes: (count: number) => Uint8Array,
) {
  const ports = portsFor(app);
  let last: { port: number; secret: string } | null = null;
  const start = async (secret: string, from: number[]) => {
    const port = await server.start(secret, from);
    if (!port) return null;
    last = { port, secret };
    return `http://127.0.0.1:${port}/__frink/${secret}${app.page}`;
  };
  return async (isWanted: () => boolean) => {
    // On the same port the page on screen goes on with the secret it has.
    const again = last && (await start(last.secret, [last.port]));
    if (again || !isWanted()) return again;
    // Whoever holds that port now may have been told it, so another port gets a new one.
    return start(hex(randomBytes(32)), ports);
  };
}
