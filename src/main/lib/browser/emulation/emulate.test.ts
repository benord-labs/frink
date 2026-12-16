import { describe, expect, it, vi } from 'vitest';
import type { EmulationState } from '../../../../shared/types/browser';
import type { CdpParams } from '../types';
import {
  applyEmulation,
  nextEmulation,
  refitEmulation,
  syncEmulation,
  withTemporaryEmulation,
} from './emulate';

type Sent = { method: string; params: CdpParams };

/** A page's CDP in a 600x700 panel whose layout follows a device override; records what was
 * sent. `hold` runs before each reply, so a test can keep a change in flight. */
function fakeCdp(hold: (method: string) => Promise<void> | void = () => undefined) {
  const sent: Sent[] = [];
  let size = { clientWidth: 600, clientHeight: 700 };
  return {
    sent,
    async send<T>(method: string, params: CdpParams = {}): Promise<T> {
      sent.push({ method, params });
      if (method === 'Emulation.setDeviceMetricsOverride') {
        size = { clientWidth: Number(params.width), clientHeight: Number(params.height) };
      }
      if (method === 'Emulation.clearDeviceMetricsOverride') {
        size = { clientWidth: 600, clientHeight: 700 };
      }
      await hold(method);
      // SAFETY: only Page.getLayoutMetrics reads a reply, and it reads exactly this field.
      return { cssLayoutViewport: size } as T;
    },
  };
}

/** A cdp whose CPU throttling call waits until `release` is called. */
function heldCdp() {
  let release = (): void => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const cdp = fakeCdp(async (method) => {
    if (method === 'Emulation.setCPUThrottlingRate') await held;
  });
  const overrideSent = () =>
    vi.waitFor(() =>
      expect(cdp.sent.map((entry) => entry.method)).toContain('Emulation.setDeviceMetricsOverride'),
    );
  return { cdp, release, overrideSent };
}

function paramsOf(sent: Sent[], method: string): CdpParams | undefined {
  return sent.findLast((entry) => entry.method === method)?.params;
}

describe('nextEmulation', () => {
  it('sets, keeps and clears settings one at a time', () => {
    const dark: EmulationState = nextEmulation({}, { viewport: 'iphone-se', colorScheme: 'dark' });
    expect(nextEmulation(dark, { network: 'slow-3g', cpuSlowdown: 4 })).toEqual({
      viewport: 'iphone-se',
      colorScheme: 'dark',
      network: 'slow-3g',
      cpuSlowdown: 4,
    });
    expect(
      nextEmulation(dark, { viewport: 'reset', reducedMotion: false, cpuSlowdown: 1 }),
    ).toEqual({ colorScheme: 'dark' });
  });
});

describe('applyEmulation', () => {
  it('applies a device scaled to fit the panel, then resets every setting', async () => {
    const cdp = fakeCdp();
    await applyEmulation(cdp, {
      viewport: 'desktop-1280',
      colorScheme: 'dark',
      reducedMotion: true,
      network: 'offline',
      cpuSlowdown: 6,
    });
    expect(paramsOf(cdp.sent, 'Emulation.setDeviceMetricsOverride')).toMatchObject({
      width: 1280,
      mobile: false,
      scale: 600 / 1280,
    });
    expect(paramsOf(cdp.sent, 'Emulation.setEmulatedMedia')).toEqual({
      features: [
        { name: 'prefers-color-scheme', value: 'dark' },
        { name: 'prefers-reduced-motion', value: 'reduce' },
      ],
    });
    expect(paramsOf(cdp.sent, 'Network.emulateNetworkConditions')).toMatchObject({ offline: true });
    expect(paramsOf(cdp.sent, 'Emulation.setCPUThrottlingRate')).toEqual({ rate: 6 });

    await applyEmulation(cdp, {});
    expect(cdp.sent.map((entry) => entry.method)).toContain('Emulation.clearDeviceMetricsOverride');
    expect(paramsOf(cdp.sent, 'Emulation.setTouchEmulationEnabled')).toEqual({ enabled: false });
    expect(paramsOf(cdp.sent, 'Network.emulateNetworkConditions')).toMatchObject({
      offline: false,
      downloadThroughput: -1,
    });
    expect(paramsOf(cdp.sent, 'Emulation.setCPUThrottlingRate')).toEqual({ rate: 1 });
  });

  it('measures the panel only before the first device, not against its own override', async () => {
    const cdp = fakeCdp();
    await applyEmulation(cdp, { viewport: 'iphone-se' });
    await applyEmulation(cdp, { viewport: 'ipad-pro' });
    const measured = cdp.sent.filter((entry) => entry.method === 'Page.getLayoutMetrics');
    expect(measured).toHaveLength(1);
    expect(paramsOf(cdp.sent, 'Emulation.setTouchEmulationEnabled')).toEqual({ enabled: true });
  });

  it('measures the panel against what the previous, still running change leaves applied', async () => {
    const { cdp, release, overrideSent } = heldCdp();
    const phone = applyEmulation(cdp, { viewport: 'iphone-se' });
    await overrideSent();
    const desktop = applyEmulation(cdp, { viewport: 'desktop-1280' });
    release();
    await Promise.all([phone, desktop]);
    expect(paramsOf(cdp.sent, 'Emulation.setDeviceMetricsOverride')).toMatchObject({
      width: 1280,
      scale: 600 / 1280,
    });
  });

  it('sends nothing on a panel resize while no device is applied', async () => {
    const cdp = fakeCdp();
    await refitEmulation(cdp, { width: 800, height: 700 });
    await applyEmulation(cdp, { colorScheme: 'dark' });
    await refitEmulation(cdp, { width: 320, height: 700 });
    expect(cdp.sent.map((entry) => entry.method)).not.toContain(
      'Emulation.setDeviceMetricsOverride',
    );
  });

  it('brings a page back in line even while another change is still being applied', async () => {
    const { cdp, release, overrideSent } = heldCdp();
    const phone = applyEmulation(cdp, { viewport: 'iphone-se' });
    await overrideSent();
    const synced = syncEmulation({ tier: 'visible', cdp }, {});
    release();
    await Promise.all([phone, synced]);
    const methods = cdp.sent.map((entry) => entry.method);
    expect(methods.lastIndexOf('Emulation.clearDeviceMetricsOverride')).toBeGreaterThan(
      methods.lastIndexOf('Emulation.setDeviceMetricsOverride'),
    );
  });
});

describe('withTemporaryEmulation', () => {
  it("applies the session's change made during a run once the run ends, without waiting on it", async () => {
    const cdp = fakeCdp();
    const page = { tier: 'visible' as const, cdp };
    await syncEmulation(page, { colorScheme: 'dark' });
    const ran = await withTemporaryEmulation(cdp, {}, async (apply) => {
      await apply({ viewport: 'iphone-se' });
      // A page woken inside the run, and the user picking a new device, both sync it.
      await syncEmulation(page, { colorScheme: 'light' });
      return paramsOf(cdp.sent, 'Emulation.setDeviceMetricsOverride')?.width;
    });
    expect(ran).toBe(375);
    const methods = cdp.sent.map((entry) => entry.method);
    expect(methods.at(-5)).toBe('Emulation.clearDeviceMetricsOverride');
    expect(paramsOf(cdp.sent, 'Emulation.setEmulatedMedia')).toMatchObject({
      features: [{ name: 'prefers-color-scheme', value: 'light' }, expect.anything()],
    });
  });

  it('sends a change whole again after one of its commands failed', async () => {
    let failing = true;
    const cdp = fakeCdp((method) => {
      if (failing && method === 'Emulation.setCPUThrottlingRate') throw new Error('page busy');
    });
    const page = { tier: 'visible' as const, cdp };
    await expect(syncEmulation(page, { viewport: 'desktop-1280' })).rejects.toThrow('page busy');
    failing = false;
    const before = cdp.sent.length;
    await syncEmulation(page, { viewport: 'desktop-1280' });
    const resent = cdp.sent.slice(before).map((entry) => entry.method);
    expect(resent).toContain('Emulation.setDeviceMetricsOverride');
    // The panel was measured once, before the first device; never against the override.
    expect(resent).not.toContain('Page.getLayoutMetrics');
    expect(paramsOf(cdp.sent, 'Emulation.setDeviceMetricsOverride')).toMatchObject({
      scale: 600 / 1280,
    });
  });
});
