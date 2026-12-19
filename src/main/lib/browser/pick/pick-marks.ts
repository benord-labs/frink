import { BROWSER_OVERLAY_ATTRIBUTE } from '../driver';

const RESET =
  'all:initial;margin:0;padding:0;border:0;background:transparent;overflow:visible;inset:auto;';

const STYLE = `
.box,.hover,.tag{position:fixed;left:0;top:0;box-sizing:border-box}
.box{border:2px solid #2563eb;border-radius:4px;background:#2563eb14}
.box span{position:absolute;left:-2px;top:-20px;min-width:18px;height:18px;padding:0 4px;box-sizing:border-box;border-radius:9px;background:#2563eb;color:#fff;font:600 12px/18px system-ui,sans-serif;text-align:center}
.box.inside span{left:2px;top:2px}
.hover{border:2px dashed #2563eb99;border-radius:3px;background:#2563eb0f}
.tag{max-width:320px;padding:2px 6px;border-radius:4px;background:#18181beb;color:#fff;font:12px/18px system-ui,sans-serif;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}`;

/**
 * Installs `globalThis.__frinkPick` in Frink's isolated world: a dashed box and label on the part
 * pointed at, numbered outlines on picked parts. Pointer-transparent, so inspect mode hits through.
 */
export const PICK_MARKS_INSTALL = `(() => {
  if (globalThis.__frinkPick) return true;
  const root = document.createElement('div');
  root.setAttribute(${JSON.stringify(BROWSER_OVERLAY_ATTRIBUTE)}, '');
  root.setAttribute('aria-hidden', 'true');
  root.popover = 'manual';
  root.style.cssText = ${JSON.stringify(RESET)} + 'position:fixed;left:0;top:0;width:0;height:0;pointer-events:none;z-index:2147483647;display:block;';
  const shadow = root.attachShadow({ mode: 'closed' });
  shadow.innerHTML = '<style>' + ${JSON.stringify(STYLE)} + '</style><div class="hover"></div><div class="tag"></div>';
  const hoverBox = shadow.querySelector('.hover');
  const plain = document.createElement('style');
  plain.textContent = '.box,.hover{background:transparent}';
  const tag = shadow.querySelector('.tag');
  const picked = [];
  // base: what the pointer is on; current: the part the arrow keys stepped to; trail: the way back.
  const hover = { base: null, current: null, trail: [] };
  let frame = 0;
  const raise = () => {
    if (!root.isConnected) document.documentElement.append(root);
    try { if (root.matches(':popover-open')) root.hidePopover(); root.showPopover(); } catch {}
  };
  const frameOf = (rect) => ({
    transform: 'translate(' + (rect.left - 2) + 'px,' + (rect.top - 2) + 'px)',
    width: rect.width + 4 + 'px',
    height: rect.height + 4 + 'px',
  });
  const sameBox = (a, b) => {
    const r = a.getBoundingClientRect(), s = b.getBoundingClientRect();
    return r.left === s.left && r.top === s.top && r.width === s.width && r.height === s.height;
  };
  const holds = (el, x, y) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  };
  const placeTag = (rect) => {
    const height = tag.offsetHeight, width = tag.offsetWidth;
    let top = rect.bottom + 6;
    if (top + height > innerHeight) top = rect.top - height - 6;
    if (top < 0) top = Math.max(rect.top, 0) + 4;
    const left = Math.max(4, Math.min(rect.left, innerWidth - width - 4));
    tag.style.transform = 'translate(' + left + 'px,' + top + 'px)';
  };
  const placeHover = () => {
    const el = hover.current;
    const shown = Boolean(el && el.isConnected);
    hoverBox.style.display = shown && !picked.some((entry) => entry.el === el) ? 'block' : 'none';
    tag.style.display = shown && tag.textContent ? 'block' : 'none';
    if (!shown) return;
    const rect = el.getBoundingClientRect();
    Object.assign(hoverBox.style, frameOf(rect));
    placeTag(rect);
  };
  const place = () => {
    picked.forEach((entry, index) => {
      const rect = entry.el.getBoundingClientRect();
      Object.assign(entry.box.style, { display: entry.el.isConnected ? 'block' : 'none' }, frameOf(rect));
      entry.box.classList.toggle('inside', rect.top < 22);
      entry.box.firstChild.textContent = String(index + 1);
    });
    placeHover();
    frame = picked.length > 0 || hover.current ? requestAnimationFrame(place) : 0;
  };
  const redraw = () => {
    raise();
    cancelAnimationFrame(frame);
    place();
  };
  const point = (el) => {
    hover.current = el;
    tag.textContent = '';
    redraw();
    return el;
  };
  // One step towards the pointer: the child under it, passing wrappers drawn the same size.
  const deeper = (from, x, y) => {
    for (let node = from; ; ) {
      const child = Array.from(node.children).find((candidate) => holds(candidate, x, y));
      if (!child) return node === from ? null : node;
      if (!sameBox(child, from)) return child;
      node = child;
    }
  };
  const wider = (from) => {
    let next = from.parentElement;
    while (next && next !== document.body && sameBox(next, from)) next = next.parentElement;
    return next && next !== document.documentElement ? next : null;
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
      redraw();
      return true;
    },
    hover(el) {
      hover.base = el;
      hover.trail = [];
      return point(el);
    },
    step(up, x, y) {
      const from = hover.current;
      if (!from) return null;
      if (up) {
        const next = wider(from);
        if (!next) return from;
        hover.trail.push(from);
        return point(next);
      }
      let back = hover.trail.pop();
      while (back && !back.isConnected) back = hover.trail.pop();
      const r = from.getBoundingClientRect();
      const next = back ?? deeper(from, x ?? r.left + r.width / 2, y ?? r.top + r.height / 2);
      return next ? point(next) : from;
    },
    label(text) {
      tag.textContent = text;
      redraw();
      return true;
    },
    target(el) {
      return hover.base === el && hover.current ? hover.current : el;
    },
    // Edit mode draws outlines with no fill, so colours on the page are judged true.
    plain() {
      shadow.append(plain);
      return true;
    },
    setHidden(hidden) {
      root.style.visibility = hidden ? 'hidden' : 'visible';
      return new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(done)); setTimeout(done, 100); });
    },
    remove() {
      cancelAnimationFrame(frame);
      picked.length = 0;
      hover.current = null;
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
/** `this` is the element under the pointer; it becomes the part being pointed at. */
export const PICK_HOVER = 'function () { return globalThis.__frinkPick?.hover(this) ?? this; }';
/** The pointer is on something Frink's world can't reach, such as a part inside a frame. */
export const PICK_UNHOVER = 'globalThis.__frinkPick?.hover(null)';
/** `this` is the element a click landed on; returns the part the arrow keys stepped to from it. */
export const PICK_TARGET = 'function () { return globalThis.__frinkPick?.target(this) ?? this; }';
/** `this` is an element; what its label needs, read in Frink's world. */
export const PART_FACTS = `function () {
  const r = this.getBoundingClientRect();
  const text = this.innerText || this.getAttribute('aria-label') || this.getAttribute('alt') || '';
  return { tag: this.localName, text: text.slice(0, 200), width: Math.round(r.width), height: Math.round(r.height) };
}`;
/** Steps to a bigger or smaller part; `point` is the pointer in CSS pixels, when known. */
export const PICK_STEP = (up: boolean, point: { x: number; y: number } | null) =>
  `globalThis.__frinkPick?.step(${up}, ${point?.x ?? 'undefined'}, ${point?.y ?? 'undefined'})`;
export const PICK_LABEL = (text: string) =>
  `globalThis.__frinkPick?.label(${JSON.stringify(text)})`;
export const PICK_MARKS_HIDE = (hidden: boolean) => `globalThis.__frinkPick?.setHidden(${hidden})`;
export const PICK_MARKS_REMOVE = 'globalThis.__frinkPick?.remove()';
export const PICK_MARKS_PLAIN = 'globalThis.__frinkPick?.plain()';
