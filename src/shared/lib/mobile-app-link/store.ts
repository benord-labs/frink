import nacl from 'tweetnacl';
import type { MobileApp } from '../../types/remote/mobile-app';

const digits = (...of: string[]) =>
  [...nacl.hash(new TextEncoder().encode(JSON.stringify(of))).slice(0, 8)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');

/** How the name of every store that belongs to one computer begins. */
export const storesOf = (deviceId: string) =>
  digits(deviceId).replace(/^(.{8})(.{4})(.{4})$/, '$1-$2-$3-');

/** Names the place on the phone where one app of one computer keeps its cookies and saved data. The
 * address is part of it: an app that takes over an id must not find the first one's sign-in. */
export function storeFor(deviceId: string, { id, origin }: Pick<MobileApp, 'id' | 'origin'>) {
  return storesOf(deviceId) + digits(deviceId, id, origin).replace(/^(.{4})/, '$1-');
}
