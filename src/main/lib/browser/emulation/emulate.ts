import {
  BROWSER_VIEWPORT_PRESETS,
  viewportPresetId,
  viewportSize,
} from '../../../../shared/lib/browser/viewport-presets';
import type {
  BrowserNetworkProfile,
  EmulationPatch,
  EmulationState,
} from '../../../../shared/types/browser';
import type { BrowserCdp, BrowserPage, BrowserSession } from '../types';

type Cdp = Pick<BrowserCdp, 'send'>;
type Size = { width: number; height: number };
type Viewport = Size & { mobile: boolean; deviceScaleFactor: number };

// Chromium DevTools' throttling presets; throughput in bytes per second.
const NETWORK: Readonly<Record<BrowserNetworkProfile, Record<string, number | boolean>>> = {
  offline: { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 },
  'slow-3g': {
    offline: false,
    latency: 2000,
    downloadThroughput: 50_000,
    uploadThroughput: 50_000,
  },
  'fast-3g': {
    offline: false,
    latency: 562.5,
    downloadThroughput: 180_000,
    uploadThroughput: 84_375,
  },
};
const NO_THROTTLING = { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 };

/** What each page's renderer currently has applied, and its own size before any device override. */
const applied = new WeakMap<Cdp, EmulationState>();
const naturalSize = new WeakMap<Cdp, Size>();
const changes = new WeakMap<Cdp, Promise<void>>();
/** Pages a change was sent to that has not fully landed: what they have applied is not known. */
const unsure = new WeakSet<Cdp>();
/** A page's temporary device run in progress, and the run queue that keeps them one at a time. */
type TemporaryRun = { restore?: EmulationState };
const temporary = new WeakMap<Cdp, TemporaryRun>();
const temporaryRuns = new WeakMap<Cdp, Promise<void>>();

/** Runs `fn` after everything earlier in this page's `queue` has settled. */
function inQueue<T>(
  queue: WeakMap<Cdp, Promise<void>>,
  cdp: Cdp,
  fn: () => Promise<T>,
): Promise<T> {
  const run = (queue.get(cdp) ?? Promise.resolve()).then(fn);
  queue.set(
    cdp,
    run.then(
      () => undefined,
      () => undefined,
    ),
  );
  return run;
}

/** One change at a time per page, so each reads what the previous one actually left applied. */
function queued<T>(cdp: Cdp, change: () => Promise<T>): Promise<T> {
  return inQueue(changes, cdp, change);
}

function withoutUnset(state: EmulationState): EmulationState {
  return Object.fromEntries(Object.entries(state).filter(([, value]) => value !== undefined));
}

function patched<T>(value: T | 'reset' | undefined, previous: T | undefined): T | undefined {
  if (value === undefined) return previous;
  return value === 'reset' ? undefined : value;
}

/** The state after `patch`: 'reset', reducedMotion false and cpuSlowdown 1 clear that setting. */
export function nextEmulation(current: EmulationState, patch: EmulationPatch): EmulationState {
  const slowdown = patch.cpuSlowdown === 1 ? 'reset' : patch.cpuSlowdown;
  const motion = patch.reducedMotion === false ? 'reset' : patch.reducedMotion;
  return withoutUnset({
    viewport: patched(patch.viewport, current.viewport),
    colorScheme: patched(patch.colorScheme, current.colorScheme),
    reducedMotion: patched<true>(motion, current.reducedMotion ? true : undefined),
    network: patched(patch.network, current.network),
    cpuSlowdown: patched(slowdown, current.cpuSlowdown),
  });
}

export function sameEmulation(a: EmulationState, b: EmulationState): boolean {
  return JSON.stringify(withoutUnset(a)) === JSON.stringify(withoutUnset(b));
}

function viewportOf(state: EmulationState): Viewport | null {
  const { viewport } = state;
  if (!viewport) return null;
  const preset = viewportPresetId(viewport);
  if (preset) return BROWSER_VIEWPORT_PRESETS[preset];
  return { ...viewportSize(viewport), deviceScaleFactor: 0 };
}

async function currentSize(cdp: Cdp): Promise<Size | null> {
  const metrics = await cdp.send<{
    cssLayoutViewport: { clientWidth: number; clientHeight: number };
  }>('Page.getLayoutMetrics');
  const { clientWidth: width, clientHeight: height } = metrics.cssLayoutViewport;
  return width > 0 && height > 0 ? { width, height } : null;
}

/** The device override; a device wider than the panel is scaled down so its whole width shows. */
function deviceMetrics(viewport: Viewport, natural: Size | undefined) {
  return {
    width: viewport.width,
    height: viewport.height,
    deviceScaleFactor: viewport.deviceScaleFactor,
    mobile: viewport.mobile,
    scale: natural ? Math.min(1, natural.width / viewport.width) : 1,
  };
}

/** Applies the whole state to one page's renderer; idempotent, so a restored page catches up. */
export function applyEmulation(cdp: Cdp, state: EmulationState): Promise<void> {
  return queued(cdp, () => applyNow(cdp, state));
}

/** Applies `state` unless the page is known to have it already. */
function applyChanged(cdp: Cdp, state: EmulationState): Promise<void> {
  const known = !unsure.has(cdp) && sameEmulation(applied.get(cdp) ?? {}, state);
  return known ? Promise.resolve() : applyNow(cdp, state);
}

/** The panel's own size, measured while no device is applied and kept while that is unsure. */
async function rememberNaturalSize(cdp: Cdp): Promise<void> {
  const bare = !unsure.has(cdp) && !viewportOf(applied.get(cdp) ?? {});
  if (!bare && naturalSize.has(cdp)) return;
  const size = await currentSize(cdp).catch(() => null);
  if (size) naturalSize.set(cdp, size);
}

async function applyNow(cdp: Cdp, state: EmulationState): Promise<void> {
  const viewport = viewportOf(state);
  if (viewport) await rememberNaturalSize(cdp);
  // Until every command has landed; a failed apply is then sent whole again next time.
  unsure.add(cdp);
  await Promise.all([
    viewport
      ? cdp.send(
          'Emulation.setDeviceMetricsOverride',
          deviceMetrics(viewport, naturalSize.get(cdp)),
        )
      : cdp.send('Emulation.clearDeviceMetricsOverride'),
    cdp.send('Emulation.setTouchEmulationEnabled', { enabled: viewport?.mobile ?? false }),
    cdp.send('Emulation.setEmulatedMedia', {
      features: [
        { name: 'prefers-color-scheme', value: state.colorScheme ?? '' },
        { name: 'prefers-reduced-motion', value: state.reducedMotion ? 'reduce' : '' },
      ],
    }),
    cdp.send(
      'Network.emulateNetworkConditions',
      state.network ? NETWORK[state.network] : NO_THROTTLING,
    ),
    cdp.send('Emulation.setCPUThrottlingRate', { rate: state.cpuSlowdown ?? 1 }),
  ]);
  applied.set(cdp, state);
  unsure.delete(cdp);
}

/** The panel now has `size`: an applied device is fitted to it again. */
export function refitEmulation(cdp: Cdp, size: Size): Promise<void> {
  return queued(cdp, async () => {
    naturalSize.set(cdp, size);
    const viewport = viewportOf(applied.get(cdp) ?? {});
    if (viewport)
      await cdp.send('Emulation.setDeviceMetricsOverride', deviceMetrics(viewport, size));
  });
}

/** Brings an awake page in line with its session's emulation; nothing to send when it already is. */
export async function syncEmulation(
  page: Pick<BrowserPage, 'tier'> & { cdp: Cdp },
  state: EmulationState,
): Promise<void> {
  if (page.tier === 'discarded' || page.tier === 'frozen') return;
  const { cdp } = page;
  const held = temporary.get(cdp);
  // Temporary settings stay until their run ends, which then applies this instead of what it found.
  if (held) held.restore = state;
  else await queued(cdp, () => applyChanged(cdp, state));
}

/** Runs `fn` with temporary device settings (via `apply`) on this page alone, one run at a time;
 * then, even after a failure, puts back what it had or what the session asked for meanwhile. */
export function withTemporaryEmulation<T>(
  cdp: Cdp,
  fallback: EmulationState,
  fn: (apply: (state: EmulationState) => Promise<void>) => Promise<T>,
): Promise<T> {
  return inQueue(temporaryRuns, cdp, () => runTemporary(cdp, fallback, fn));
}

async function runTemporary<T>(
  cdp: Cdp,
  fallback: EmulationState,
  fn: (apply: (state: EmulationState) => Promise<void>) => Promise<T>,
): Promise<T> {
  const held: TemporaryRun = {};
  temporary.set(cdp, held);
  const found = await queued(cdp, async () => applied.get(cdp) ?? fallback);
  try {
    return await fn((state) => queued(cdp, () => applyChanged(cdp, state)));
  } finally {
    temporary.delete(cdp);
    const restore = held.restore ?? found;
    await queued(cdp, () => applyChanged(cdp, restore)).catch(() => undefined);
  }
}

/** Sets the session's emulation and applies it to every awake page; asleep pages catch up on wake. */
export async function setSessionEmulation(
  session: BrowserSession,
  next: EmulationState,
): Promise<EmulationState> {
  session.setEmulation(next);
  await Promise.all(session.pages.map((page) => syncEmulation(page, next).catch(() => undefined)));
  return next;
}

/** The panel's device picker and browser_emulate both change emulation through this. */
export function emulate(session: BrowserSession, patch: EmulationPatch): Promise<EmulationState> {
  return setSessionEmulation(session, nextEmulation(session.state().emulation, patch));
}
