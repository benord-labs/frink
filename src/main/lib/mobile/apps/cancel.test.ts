import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  envelopeBodyParts,
  type MobileEnvelope,
} from '../../../../shared/types/remote/mobile-envelope';
import { APP_PATH, packHead } from '../../../../shared/lib/mobile-app-link';
import { appStorage, saveApp } from '../../apps/installed';
import { startTestApp, type TestApp } from '../../apps/test-app';
import { freshDb } from '../../db/test-utils/fresh-db';
import { createBodyBudget, createChannelBridge } from '../channel-bridge';
import { MobilePairingStore } from '../pairing-store';
import { createMobileApp } from '../server';
import { createAppForwarder } from './forward';

setFlagsFromString('--expose-gc');
const collectGarbage: () => void = runInNewContext('gc');
let app: TestApp;
let folder: string;
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'frink-mobile-cancel-'));
});
afterEach(async () => {
  await app.close();
  await rm(folder, { recursive: true, force: true });
});

async function pair() {
  const store = new MobilePairingStore(join(folder, 'mobile.json'));
  await store.initialize();
  await store.enable();
  const address = { relay: 'https://relay.frink.dev', route: 'a'.repeat(64), key: 'K'.repeat(43) };
  const { pairing } = await store.pair({ ...address, machine: 'Mac' });
  const { token } = await store.redeem(pairing.code, 'Phone');
  return { store, token };
}

/** A phone's channel to one app, over everything that lies between them on the computer. */
async function phone() {
  const db = freshDb();
  appStorage.getDatabase = () => db;
  const mcp = { url: '/mcp', auth: 'bearer' as const };
  const about = { name: 'Stockroom', description: '', page: '/', icon: null, mcp, local: null };
  saveApp({ id: 'stockroom', origin: app.origin, ...about });
  const { store, token } = await pair();
  const sent: MobileEnvelope[] = [];
  const mobile = createMobileApp(store, async () => 'ok', undefined, createAppForwarder());
  const bridge = createChannelBridge({
    fetch: (request) => mobile.fetch(request),
    send: async (envelope) => void sent.push(envelope),
    fail: () => {},
    authenticate: (credential) => store.authenticate(credential),
    budget: createBodyBudget(1024 * 1024),
    streams: { register: () => {}, unregister: () => {} },
  });
  const ask = (id: number, path: string) => {
    const body = packHead({
      id: 'stockroom',
      origin: app.origin,
      method: 'GET',
      path,
      headers: [],
    });
    const headers = { Authorization: `Bearer ${token}` };
    for (const part of envelopeBodyParts(body))
      bridge.receive({ t: 'req', id, path: APP_PATH, headers, ...part });
  };
  return { bridge, sent, ask };
}

it.each([
  ['before it answered', false],
  ['in the middle of its answer', true],
])('an app hears that the phone stopped waiting %s, whatever was collected', async (_, answers) => {
  const closed = vi.fn();
  app = await startTestApp({
    routes: {
      '/feed': (_request, response) => {
        response.once('close', closed);
        if (answers)
          response.writeHead(200, { 'content-type': 'text/event-stream' }).write('data: 1\n\n');
      },
    },
  });
  const { bridge, sent, ask } = await phone();
  const ids = [0, 1, 2, 3, 4, 5, 6, 7];
  for (const id of ids) ask(id, '/feed');
  await vi.waitFor(() => expect(app.requests).toHaveLength(8));
  // Each says first that it is a live feed, then its first word.
  if (answers) await vi.waitFor(() => expect(sent).toHaveLength(16));
  for (let round = 0; round < 3; round++) {
    collectGarbage();
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  for (const id of ids) bridge.receive({ t: 'cancel', id });
  await vi.waitFor(() => expect(closed).toHaveBeenCalledTimes(8));
  ask(8, '/');
  await vi.waitFor(() => expect(sent.at(-1)).toMatchObject({ id: 8, status: 200 }));
});
