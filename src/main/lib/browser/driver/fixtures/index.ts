import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { BrowserCdpListener, CdpParams } from '../../types';
import type { CdpWire } from '../cdp-wire';

/** A CDP call recorded from the spike page in Electron (see spike-page.json). */
export type RecordedCall = {
  method: string;
  sessionId?: string;
  params: CdpParams;
  result: CdpParams;
};
type RecordedEvent = { method: string; params: { sessionId: string } };
type SpikeFixture = { url: string; events: RecordedEvent[]; calls: RecordedCall[] };

export function loadSpikeFixture(): SpikeFixture {
  return JSON.parse(readFileSync(path.join(__dirname, 'spike-page.json'), 'utf8'));
}

export type FakeWire = {
  wire: CdpWire;
  sent: Array<{ method: string; sessionId?: string }>;
  attachCount: () => number;
  /** Set when the page's webContents is gone. */
  destroyed: boolean;
  /** The driver's own handlers, so tests deliver CDP events and detaches. */
  handlers: {
    message: BrowserCdpListener;
    detach: (reason: string) => void;
  };
};

/** The replay page's own script context: its main frame's document at http://127.0.0.1:1. */
export const TOP_CONTEXT = {
  id: 1,
  origin: 'http://127.0.0.1:1',
  uniqueId: 'top-document',
  auxData: { frameId: 'main', isDefault: true },
};

/** A debugger stand-in that answers recorded calls and `{}` for anything else, e.g. enables. */
export function replayWire(calls: readonly RecordedCall[], reply = defaultReply(calls)): FakeWire {
  let attached = false;
  let attaches = 0;
  const fake: FakeWire = {
    sent: [],
    attachCount: () => attaches,
    destroyed: false,
    handlers: { message: () => {}, detach: () => {} },
    wire: {
      attach: () => {
        attached = true;
        attaches += 1;
      },
      isAttached: () => attached,
      sendCommand: (method, params, sessionId) => {
        fake.sent.push({ method, sessionId });
        // As Chromium does, Runtime.enable reports the contexts that already exist.
        if (method === 'Runtime.enable' && !sessionId) {
          fake.handlers.message('Runtime.executionContextCreated', { context: TOP_CONTEXT });
        }
        return reply(method, params, sessionId);
      },
      onMessage: (fn) => {
        fake.handlers.message = fn;
      },
      onDetach: (fn) => {
        fake.handlers.detach = (reason) => {
          attached = false;
          fn(reason);
        };
      },
      url: () => 'http://127.0.0.1:1/',
      frameOrigin: () => undefined,
      isDestroyed: () => fake.destroyed,
      waitForCommit: () => Promise.resolve(),
    },
  };
  return fake;
}

type Reply = CdpWire['sendCommand'];

export function defaultReply(calls: readonly RecordedCall[]): Reply {
  return async (method, params, sessionId) =>
    calls.find(
      (call) =>
        call.method === method &&
        call.sessionId === sessionId &&
        JSON.stringify(call.params) === JSON.stringify(params),
    )?.result ?? {};
}
