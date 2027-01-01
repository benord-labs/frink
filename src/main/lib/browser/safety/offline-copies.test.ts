import { EventEmitter } from 'node:events';
import type { ServiceWorkerInfo, Session } from 'electron';
import { expect, it, vi } from 'vitest';
import { stub } from '../test-stub';
import { mayBeOfflineCopy, watchOfflineCopies } from './offline-copies';

const worker = (scope: string) => ({ scope, scriptUrl: `${scope}sw.js`, versionId: 1 });

function profile() {
  const events = new EventEmitter();
  let running: Record<number, Partial<ServiceWorkerInfo>> = {};
  const on = vi.fn(events.on.bind(events));
  const serviceWorkers = stub<Session['serviceWorkers']>({
    getAllRunning: stub<Session['serviceWorkers']['getAllRunning']>(() => running),
    on: stub<Session['serviceWorkers']['on']>(on),
  });
  const run = (...scopes: string[]) => {
    running = Object.fromEntries(scopes.map((scope, id) => [id, worker(scope)]));
    events.emit('running-status-changed');
  };
  return { session: stub<Session>({ serviceWorkers }), run, on };
}

it('knows the sites whose worker ran, also once it stopped, in that profile only', () => {
  const [one, other] = [profile(), profile()];
  for (const { session } of [one, one, other]) watchOfflineCopies(session);
  expect(one.on).toHaveBeenCalledTimes(1);
  expect(mayBeOfflineCopy(one.session, 'https://shop.example')).toBe(false);
  one.run('https://shop.example/help/');
  one.run();
  expect(mayBeOfflineCopy(one.session, 'https://shop.example')).toBe(true);
  expect(mayBeOfflineCopy(one.session, 'https://news.example')).toBe(false);
  expect(mayBeOfflineCopy(other.session, 'https://shop.example')).toBe(false);
});

it('knows nothing of a profile no page was opened in', () => {
  expect(mayBeOfflineCopy(profile().session, 'https://shop.example')).toBe(false);
});
