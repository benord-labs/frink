import { HTMLElement, Window } from 'happy-dom';
import { describe, expect, it, vi } from 'vitest';
import { BROWSER_OVERLAY_ATTRIBUTE } from '../driver';
import {
  hideDuringCaptures,
  type OverlayContents,
  showAgentPointer,
  withOverlayHidden,
} from './overlay';

function fakeContents() {
  const scripts: string[] = [];
  const wc: OverlayContents = {
    isDestroyed: () => false,
    executeJavaScriptInIsolatedWorld: async (_world, [script]) => {
      scripts.push(script?.code ?? '');
      return null;
    },
  };
  return { wc, scripts };
}

describe('withOverlayHidden', () => {
  it('hides the cursor and every registered mark around the capture, then shows them again', async () => {
    const { wc, scripts } = fakeContents();
    const order: string[] = [];
    const stop = hideDuringCaptures(wc, async (hidden) => {
      order.push(hidden ? 'hide marks' : 'show marks');
    });
    const result = await withOverlayHidden(wc, async () => {
      order.push('capture');
      return 'image';
    });
    expect(result).toBe('image');
    expect(order).toEqual(['hide marks', 'capture', 'show marks']);
    expect(scripts).toEqual([
      'globalThis.__frinkHidden = true; globalThis.__frinkOverlay?.setHidden(true)',
      'globalThis.__frinkHidden = false; globalThis.__frinkOverlay?.setHidden(false)',
    ]);
    stop();
    order.length = 0;
    await withOverlayHidden(wc, async () => order.push('capture'));
    expect(order).toEqual(['capture']);
  });

  it('shows the marks again only when the last of overlapping captures ends', async () => {
    const { wc, scripts } = fakeContents();
    const order: string[] = [];
    hideDuringCaptures(wc, async (hidden) => {
      order.push(hidden ? 'hide' : 'show');
    });
    let finishSecond = (): void => undefined;
    const second = new Promise<void>((resolve) => {
      finishSecond = resolve;
    });
    const slow = withOverlayHidden(wc, async () => {
      await second;
      order.push('second captured');
    });
    await withOverlayHidden(wc, async () => order.push('first captured'));
    finishSecond();
    await slow;
    expect(order).toEqual(['hide', 'first captured', 'second captured', 'show']);
    expect(scripts.filter((code) => code.includes('setHidden(false)'))).toHaveLength(1);
  });

  it('still captures when a mark fails to hide, by rejecting or by throwing', async () => {
    const { wc } = fakeContents();
    hideDuringCaptures(wc, () => Promise.reject(new Error('page gone')));
    hideDuringCaptures(wc, () => {
      throw new Error('picker gone');
    });
    const capture = vi.fn(async () => 'image');
    await expect(withOverlayHidden(wc, capture)).resolves.toBe('image');
  });

  it('keeps a cursor a click draws while a capture runs out of that capture', async () => {
    const page = new Window();
    const wc: OverlayContents = {
      isDestroyed: () => false,
      executeJavaScriptInIsolatedWorld: async (_world, [script]) => page.eval(script?.code ?? ''),
    };
    const overlay = () => {
      const root = page.document.querySelector(`[${BROWSER_OVERLAY_ATTRIBUTE}]`);
      return root instanceof HTMLElement ? root.style.visibility : undefined;
    };
    let drawnDuringCapture: string | undefined;
    await withOverlayHidden(wc, async () => {
      await showAgentPointer(wc, { x: 5, y: 5 }, null, 'Clicking');
      drawnDuringCapture = overlay();
    });
    expect(drawnDuringCapture).toBe('hidden');
    expect(overlay()).toBe('visible');
    await page.happyDOM.close();
  });
});
