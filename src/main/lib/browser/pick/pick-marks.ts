import { BROWSER_OVERLAY_ATTRIBUTE } from '../driver';

const RESET =
  'all:initial;margin:0;padding:0;border:0;background:transparent;overflow:visible;inset:auto;';

const STYLE = `
.box{position:fixed;left:0;top:0;box-sizing:border-box;border:2px solid #2563eb;border-radius:4px;background:#2563eb14}
.box span{position:absolute;left:-2px;top:-20px;min-width:18px;height:18px;padding:0 4px;box-sizing:border-box;border-radius:9px;background:#2563eb;color:#fff;font:600 12px/18px system-ui,sans-serif;text-align:center}`;

/**
 * Installs `globalThis.__frinkPick` in Frink's isolated world: numbered outlines that follow the
 * picked elements. Pointer-transparent, so inspect mode still hits the element underneath.
 */
export const PICK_MARKS_INSTALL = `(() => {
  if (globalThis.__frinkPick) return true;
  const root = document.createElement('div');
  root.setAttribute(${JSON.stringify(BROWSER_OVERLAY_ATTRIBUTE)}, '');
  root.setAttribute('aria-hidden', 'true');
  root.popover = 'manual';
  root.style.cssText = ${JSON.stringify(RESET)} + 'position:fixed;left:0;top:0;width:0;height:0;pointer-events:none;z-index:2147483647;display:block;';
  const shadow = root.attachShadow({ mode: 'closed' });
  shadow.innerHTML = '<style>' + ${JSON.stringify(STYLE)} + '</style>';
  const picked = [];
  let frame = 0;
  const raise = () => {
    if (!root.isConnected) document.documentElement.append(root);
    try { if (root.matches(':popover-open')) root.hidePopover(); root.showPopover(); } catch {}
  };
  const place = () => {
    picked.forEach((entry, index) => {
      const rect = entry.el.getBoundingClientRect();
      Object.assign(entry.box.style, {
        display: entry.el.isConnected ? 'block' : 'none',
        transform: 'translate(' + (rect.left - 2) + 'px,' + (rect.top - 2) + 'px)',
        width: rect.width + 4 + 'px',
        height: rect.height + 4 + 'px',
      });
      entry.box.firstChild.textContent = String(index + 1);
    });
    frame = picked.length > 0 ? requestAnimationFrame(place) : 0;
  };
  globalThis.__frinkPick = {
    mark(el, on) {
      const at = picked.findIndex((entry) => entry.el === el);
      if (!on && at >= 0) picked.splice(at, 1)[0].box.remove();
      if (on && at < 0) {
        const box = document.createElement('div');
        box.className = 'box';
        box.append(document.createElement('span'));
        shadow.append(box);
        picked.push({ el, box });
      }
      raise();
      cancelAnimationFrame(frame);
      place();
      return true;
    },
    setHidden(hidden) {
      root.style.visibility = hidden ? 'hidden' : 'visible';
      return new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(done)); setTimeout(done, 100); });
    },
    remove() {
      cancelAnimationFrame(frame);
      picked.length = 0;
      root.remove();
      delete globalThis.__frinkPick;
    },
  };
  raise();
  return true;
})()`;

/** `this` is the element; marks or unmarks it. */
export const PICK_MARK =
  'function (on) { return globalThis.__frinkPick ? globalThis.__frinkPick.mark(this, on) : false; }';
export const PICK_MARKS_HIDE = (hidden: boolean) => `globalThis.__frinkPick?.setHidden(${hidden})`;
export const PICK_MARKS_REMOVE = 'globalThis.__frinkPick?.remove()';
