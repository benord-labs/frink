import { z } from 'zod';
import type { EmulationState, ViewRect } from '../../../../shared/types/browser';
import { withOverlayHidden } from '../control';
import { OVERLAY_WORLD_ID } from '../control/overlay-script';
import { withTemporaryEmulation } from '../emulation/emulate';
import type { BrowserPage, BrowserSession } from '../types';

/** What proof and sheet need of a capture; Electron's NativeImage fits, tests pass a stand-in. */
export interface CapturedImage {
  getSize(): { width: number; height: number };
  resize(options: {
    width: number;
    height: number;
    quality?: 'good' | 'better' | 'best';
  }): CapturedImage;
  crop(rect: { x: number; y: number; width: number; height: number }): CapturedImage;
  toJPEG(quality: number): Buffer;
  toPNG(): Buffer;
  toBitmap(): Buffer;
}

/** One viewport capture with its CSS size and the mask rects (viewport CSS px) found before it. */
export type PageFrame = {
  image: CapturedImage;
  cssWidth: number;
  cssHeight: number;
  masks: ViewRect[];
};

type LayoutMetrics = { cssLayoutViewport: { clientWidth: number; clientHeight: number } };

const MAX_MASK_RECTS = 50;
// A page stuck in a long task must not hold the capture forever.
const SETTLE_TIMEOUT_MS = 3_000;

/** Runs in the overlay's isolated world, so the page cannot fake the frames or the rects. */
function settleScript(selectors: readonly string[], waitMs: number): string {
  return `(async () => {
  const frame = () => new Promise((done) => { requestAnimationFrame(() => done()); setTimeout(done, 250); });
  await frame();
  await frame();
  await Promise.race([document.fonts ? document.fonts.ready : null, new Promise((done) => setTimeout(done, 1000))]);
  await new Promise((done) => setTimeout(done, ${waitMs}));
  const rects = [];
  for (const selector of ${JSON.stringify(selectors)}) {
    let nodes = [];
    try { nodes = document.querySelectorAll(selector); } catch {}
    for (const node of nodes) {
      const box = node.getBoundingClientRect();
      if (box.width > 0 && box.height > 0 && rects.length < ${MAX_MASK_RECTS}) {
        rects.push({ x: box.x, y: box.y, width: box.width, height: box.height });
      }
    }
  }
  return rects;
})()`;
}

const pageRect = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
  width: z.number().finite(),
  height: z.number().finite(),
});

/** Waits two animation frames, web fonts and `waitMs`, then measures the mask selectors. */
async function settleAndMeasure(
  page: BrowserPage,
  selectors: readonly string[],
  waitMs: number,
): Promise<ViewRect[]> {
  const wc = page.webContents;
  if (wc.isDestroyed()) return [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), SETTLE_TIMEOUT_MS + waitMs);
  });
  const script = wc
    .executeJavaScriptInIsolatedWorld(OVERLAY_WORLD_ID, [{ code: settleScript(selectors, waitMs) }])
    .catch(() => null);
  const answer = await Promise.race([script, timeout]).finally(() => clearTimeout(timer));
  const rects = z.array(z.unknown()).safeParse(answer);
  if (!rects.success) return [];
  const valid = rects.data.flatMap((rect): ViewRect[] => {
    const parsed = pageRect.safeParse(rect);
    return parsed.success ? [parsed.data] : [];
  });
  return valid.slice(0, MAX_MASK_RECTS);
}

/** A settled viewport capture without the agent's cursor, halo or caption. */
export async function captureFrame(
  page: BrowserPage,
  opts: { mask: readonly string[]; waitMs: number },
): Promise<PageFrame> {
  const masks = await settleAndMeasure(page, opts.mask, opts.waitMs);
  const metrics = await page.cdp.send<LayoutMetrics>('Page.getLayoutMetrics');
  const image: CapturedImage = await withOverlayHidden(page.webContents, () =>
    page.screenshot({ format: 'png', overlay: 'hide' }),
  );
  const { clientWidth, clientHeight } = metrics.cssLayoutViewport;
  return { image, cssWidth: clientWidth, cssHeight: clientHeight, masks };
}

/** Runs `fn` with `state` applied to this page only, one such run at a time per page, then puts
 * back what the page had. */
export function withPageEmulation<T>(
  page: BrowserPage,
  session: BrowserSession,
  state: EmulationState,
  fn: () => Promise<T>,
): Promise<T> {
  return withTemporaryEmulation(page.cdp, session.state().emulation, async (apply) => {
    await apply(state);
    return fn();
  });
}
