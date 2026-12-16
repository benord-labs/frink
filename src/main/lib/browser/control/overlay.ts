import type { WebContents } from 'electron';
import type { ViewRect } from '../../../../shared/types/browser';
import { OVERLAY_INSTALL, OVERLAY_WORLD_ID } from './overlay-script';

/** The part of a page's contents the overlay needs. */
export type OverlayContents = Pick<WebContents, 'executeJavaScriptInIsolatedWorld' | 'isDestroyed'>;

/** How long the cursor glides before the click lands, so the user sees where it goes. */
const GLIDE_MS = 160;
// A page busy in a long task must not hold up the agent's action for the cursor's sake.
const SCRIPT_TIMEOUT_MS = 1_000;

/** Hides (true) or shows again (false) other Frink marks drawn in the page. */
export type CaptureHider = (hidden: boolean) => Promise<void>;

const captureHiders = new WeakMap<OverlayContents, Set<CaptureHider>>();
/** Captures in flight per page; the marks come back only when the last one ends. */
const hiddenFor = new WeakMap<OverlayContents, { captures: number; hidden: Promise<void> }>();

function withinTimeout<T>(script: Promise<T>): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), SCRIPT_TIMEOUT_MS);
  });
  return Promise.race([script.catch(() => null), timeout]).finally(() => clearTimeout(timer));
}

/** Runs `code` in the overlay's world; true only when it answered `true` in time. */
async function run(wc: OverlayContents, code: string): Promise<boolean> {
  if (wc.isDestroyed()) return false;
  const answer = await withinTimeout(
    wc.executeJavaScriptInIsolatedWorld(OVERLAY_WORLD_ID, [{ code }]),
  );
  return answer === true;
}

/** Keeps more marks, such as the element picker's outlines, out of every capture of this page. */
export function hideDuringCaptures(wc: OverlayContents, hide: CaptureHider): () => void {
  const hiders = captureHiders.get(wc) ?? new Set<CaptureHider>();
  captureHiders.set(wc, hiders);
  hiders.add(hide);
  return () => {
    hiders.delete(hide);
  };
}

/** Moves the agent's cursor and halo to the target with a caption, then waits for the glide.
 * The caller only does this for a page on screen; with reduced motion nothing is drawn. */
export async function showAgentPointer(
  wc: OverlayContents,
  point: { x: number; y: number },
  box: ViewRect | null,
  caption: string,
): Promise<void> {
  const args = [point.x, point.y, JSON.stringify(caption)].join(',');
  const drawn = await run(
    wc,
    `${OVERLAY_INSTALL} && (globalThis.__frinkOverlay.move(${args}), globalThis.__frinkOverlay.halo(${JSON.stringify(box)}), true)`,
  );
  if (drawn) await new Promise((resolve) => setTimeout(resolve, GLIDE_MS));
}

/** A hider that throws instead of rejecting counts as one that failed, never as a failed capture. */
function runHider(hide: CaptureHider, hidden: boolean): Promise<void | null> {
  return withinTimeout(Promise.resolve().then(() => hide(hidden)));
}

// The world remembers the state, so an overlay a click installs mid-capture starts hidden.
async function setHidden(wc: OverlayContents, hidden: boolean): Promise<void> {
  const others = [...(captureHiders.get(wc) ?? [])].map((hide) => runHider(hide, hidden));
  const script = `globalThis.__frinkHidden = ${hidden}; globalThis.__frinkOverlay?.setHidden(${hidden})`;
  await Promise.all([run(wc, script), ...others]);
}

/** Runs a capture with the cursor, halo, caption and any other Frink marks out of the picture. */
export async function withOverlayHidden<T>(wc: OverlayContents, capture: () => Promise<T>) {
  const held = hiddenFor.get(wc) ?? { captures: 0, hidden: Promise.resolve() };
  hiddenFor.set(wc, held);
  if (held.captures === 0) held.hidden = setHidden(wc, true);
  held.captures += 1;
  try {
    await held.hidden;
    return await capture();
  } finally {
    held.captures -= 1;
    if (held.captures === 0) await setHidden(wc, false);
  }
}

/** Takes the overlay out of the page, e.g. when the agent's turn ends. */
export async function removeOverlay(wc: OverlayContents): Promise<void> {
  await run(wc, 'globalThis.__frinkOverlay?.remove()');
}
