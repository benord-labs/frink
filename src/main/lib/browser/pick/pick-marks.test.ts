// @vitest-environment happy-dom
import { runInThisContext } from 'node:vm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PICK_MARKS_INSTALL, PICK_MARKS_REMOVE } from './pick-marks';

type Overlay = {
  hover(el: Element): Element;
  step(up: boolean, x?: number, y?: number): Element | null;
  target(el: Element): Element;
};

declare global {
  var __frinkPick: Overlay | undefined;
}

/** Boxes by element id; anything unlisted has no box. */
const BOXES = new Map<string, [number, number, number, number]>([
  ['wrap', [0, 0, 400, 100]],
  ['inner', [0, 0, 400, 100]],
  ['text', [0, 40, 400, 20]],
  ['card', [0, 200, 300, 150]],
  ['cta', [10, 300, 100, 40]],
]);

function rect(el: Element) {
  const [left, top, width, height] = BOXES.get(el.id) ?? [0, 0, 0, 0];
  return { left, top, width, height, right: left + width, bottom: top + height, x: left, y: top };
}

function overlay(): Overlay {
  const pick = globalThis.__frinkPick;
  if (!pick) throw new Error('the overlay is not installed');
  return pick;
}

/** Runs a page script in this test's page. */
function runInPage(code: string): void {
  runInThisContext(code);
}

const byId = (id: string) => document.getElementById(id) ?? document.body;

beforeEach(() => {
  document.body.innerHTML = `
    <div id="wrap"><div id="inner"><p id="text" style="pointer-events:none">Try</p></div></div>
    <section id="card"><button id="cta">Go</button></section>`;
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return DOMRect.fromRect(rect(this));
  });
  runInPage(PICK_MARKS_INSTALL);
});

afterEach(() => {
  runInPage(PICK_MARKS_REMOVE);
  vi.restoreAllMocks();
});

describe('the picker overlay', () => {
  it('↑ picks the part around the one pointed at, and ↓ comes back to it', () => {
    overlay().hover(byId('cta'));
    expect(overlay().step(true)).toBe(byId('card'));
    expect(overlay().step(false)).toBe(byId('cta'));
  });

  it('↑ skips a wrapper drawn the same size as the part inside it', () => {
    overlay().hover(byId('inner'));
    expect(overlay().step(true)).toBe(document.body);
  });

  it('↓ from a wrapper the page handed over reaches the text under the pointer', () => {
    overlay().hover(byId('wrap'));
    expect(overlay().step(false, 200, 50)).toBe(byId('text'));
    expect(overlay().step(false, 200, 50)).toBe(byId('text'));
  });

  it('↓ passes over a part the page has removed since', () => {
    overlay().hover(byId('cta'));
    overlay().step(true);
    byId('cta').remove();
    expect(overlay().step(false)).toBe(byId('card'));
  });

  it('a click on the element pointed at picks the part the arrows stepped to', () => {
    overlay().hover(byId('cta'));
    overlay().step(true);
    expect(overlay().target(byId('cta'))).toBe(byId('card'));
    expect(overlay().target(byId('wrap'))).toBe(byId('wrap'));
  });
});
