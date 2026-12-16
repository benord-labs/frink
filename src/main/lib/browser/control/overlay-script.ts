// Top-layer popover cursor adapted from T3 Code (apps/desktop/src/preview/RecordingCursor.ts), MIT licence.
import { BROWSER_OVERLAY_ATTRIBUTE } from '../driver';

/** The isolated world the overlay runs in: page scripts share its DOM but never its globals. */
export const OVERLAY_WORLD_ID = 1999;

const RESET =
  'all:initial;margin:0;padding:0;border:0;background:transparent;overflow:visible;inset:auto;animation:none;transition:none;';

const STYLE = `
.cursor{position:fixed;left:0;top:0;width:22px;height:22px;transition:transform 160ms ease-out;filter:drop-shadow(0 1px 2px #0005)}
.halo{position:fixed;display:none;border:2px solid #2563eb;border-radius:6px;background:#2563eb1a;box-shadow:0 0 0 4px #2563eb26;transition:left 160ms ease-out,top 160ms ease-out,width 160ms ease-out,height 160ms ease-out}
.caption{position:fixed;left:0;top:0;display:none;max-width:280px;padding:3px 8px;border-radius:999px;background:#111827e6;color:#fff;font:500 12px/18px system-ui,sans-serif;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;transition:transform 160ms ease-out}`;

const CURSOR_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="white" stroke="#2563eb" stroke-width="2" stroke-linejoin="round"><path d="M4.04 4.69a.5.5 0 0 1 .65-.65l16 6.5a.5.5 0 0 1-.06.95l-6.12 1.58a2 2 0 0 0-1.44 1.44l-1.58 6.12a.5.5 0 0 1-.95.06z"/></svg>';

/** Installs `globalThis.__frinkOverlay` once per document and evaluates to true; with reduced
 * motion it installs nothing and evaluates to false. The snapshot leaves the marked root out. */
export const OVERLAY_INSTALL = `(() => {
  if (globalThis.__frinkOverlay) return true;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
  const root = document.createElement('div');
  root.setAttribute(${JSON.stringify(BROWSER_OVERLAY_ATTRIBUTE)}, '');
  root.setAttribute('aria-hidden', 'true');
  root.popover = 'manual';
  root.style.cssText = ${JSON.stringify(RESET)} + 'position:fixed;left:0;top:0;width:100vw;height:100vh;pointer-events:none;z-index:2147483647;display:block;';
  if (globalThis.__frinkHidden) root.style.visibility = 'hidden';
  const shadow = root.attachShadow({ mode: 'closed' });
  shadow.innerHTML = '<style>' + ${JSON.stringify(STYLE)} + '</style><div class="halo"></div><div class="caption"></div><div class="cursor">' + ${JSON.stringify(CURSOR_SVG)} + '</div>';
  const [halo, caption, cursor] = shadow.querySelectorAll('div');
  let captionTimer;
  const raise = () => {
    if (!root.isConnected) document.documentElement.append(root);
    try { if (root.matches(':popover-open')) root.hidePopover(); root.showPopover(); } catch {}
  };
  raise();
  const observer = new MutationObserver(raise);
  observer.observe(document, { subtree: true, attributes: true, attributeFilter: ['open'] });
  document.addEventListener('fullscreenchange', raise);
  globalThis.__frinkOverlay = {
    move(x, y, text) {
      raise();
      cursor.style.transform = 'translate(' + x + 'px,' + y + 'px)';
      caption.textContent = text || '';
      caption.style.display = text ? 'block' : 'none';
      caption.style.transform = 'translate(' + (x + 18) + 'px,' + (y + 20) + 'px)';
      clearTimeout(captionTimer);
      captionTimer = setTimeout(() => { caption.style.display = 'none'; }, 1500);
    },
    halo(rect) {
      halo.style.display = rect ? 'block' : 'none';
      if (rect) Object.assign(halo.style, { left: rect.x - 3 + 'px', top: rect.y - 3 + 'px', width: rect.width + 6 + 'px', height: rect.height + 6 + 'px' });
    },
    setHidden(hidden) {
      root.style.visibility = hidden ? 'hidden' : 'visible';
      // Resolve once a frame without the overlay is on screen, so a capture never includes it.
      return new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(done)); setTimeout(done, 100); });
    },
    remove() {
      observer.disconnect();
      document.removeEventListener('fullscreenchange', raise);
      root.remove();
      delete globalThis.__frinkOverlay;
    },
  };
  return true;
})()`;
