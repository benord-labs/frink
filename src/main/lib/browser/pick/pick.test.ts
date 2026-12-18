import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import type { BrowserPickEvent } from '../../../../shared/types/browser';
import type { EncodableImage } from '../../chat-artifacts';
import type { CaptureHider } from '../control';
import type { BrowserCdpListener, CdpParams } from '../types';
import { cropRegion } from './crop';
import { trimHtml } from './element-details';
import { finishPick, MAX_PICKED, onPickState, type PickTarget, pickKey, startPick } from './index';
import {
  PART_FACTS,
  PICK_LABEL,
  PICK_MARK,
  PICK_MARKS_HIDE,
  PICK_STEP,
  PICK_TARGET,
  PICK_UNHOVER,
} from './pick-marks';

type Call = { method: string; params: CdpParams };
type Asked = { node: number; inWorld: boolean; objectId: string; fn: string; nodeId: number };

/** A node id the fake treats as inside another frame, out of reach of Frink's world. */
const FRAMED = 99;
/** The part a click lands on after ↑ stepped out from the clicked element. */
const STEPPED = 70;

const project = fs.mkdtempSync(path.join(os.tmpdir(), 'frink-pick-'));
const cardFile = path.join(project, 'src', 'Card.tsx');
fs.mkdirSync(path.dirname(cardFile));
fs.writeFileSync(cardFile, 'export function Card() {}\n');

const BOX = { model: { border: [10, 20, 110, 20, 110, 60, 10, 60] } };

/** Canned answers for the CDP calls a pick makes; node 7 is a button, node 8 a heading. */
function reply(method: string, { node, inWorld, objectId, fn, nodeId }: Asked): CdpParams {
  if (method === 'DOM.resolveNode' && nodeId === FRAMED) throw new Error('No node in this world');
  if (fn === PART_FACTS)
    return { result: { value: { tag: 'button', text: 'Buy', width: 100, height: 40 } } };
  if (fn === PICK_TARGET && objectId.startsWith('obj-8-'))
    return { result: { objectId: 'stepped' } };
  if (method === 'DOM.describeNode' && (objectId === 'stepped' || node === STEPPED)) {
    return { node: { backendNodeId: STEPPED, nodeName: 'SECTION', localName: 'section' } };
  }
  switch (method) {
    case 'Page.getFrameTree':
      return { frameTree: { frame: { id: 'main' } } };
    case 'Page.createIsolatedWorld':
      return { executionContextId: 99 };
    case 'DOM.describeNode':
      return {
        node: { nodeName: node === 7 ? 'BUTTON' : 'H1', localName: node === 7 ? 'button' : 'h1' },
      };
    case 'DOM.getOuterHTML':
      return { outerHTML: node === 7 ? `<button>${'x'.repeat(700)}</button>` : '<h1>Shop</h1>' };
    case 'DOM.getBoxModel':
      return BOX;
    case 'DOM.pushNodesByBackendIdsToFrontend':
      return { nodeIds: [node + 100] };
    case 'CSS.getComputedStyleForNode':
      return {
        computedStyle: [
          { name: 'color', value: 'rgb(255, 255, 255)' },
          { name: 'background-color', value: 'rgba(0, 0, 0, 0)' },
          ...['top', 'right', 'bottom', 'left'].map((side, i) => ({
            name: `padding-${side}`,
            value: i % 2 ? '16px' : '8px',
          })),
        ],
      };
    case 'DOM.resolveNode':
      return { object: { objectId: `obj-${node}-${inWorld ? 'world' : 'page'}` } };
    case 'Runtime.callFunctionOn':
      return objectId.endsWith('page')
        ? {
            result: {
              value: {
                selector: 'main > button.buy',
                text: 'Buy',
                components: ['PricingCard', 'App'],
                source: { file: cardFile, line: 12, approximate: false },
              },
            },
          }
        : { result: { value: true } };
    case 'Page.getLayoutMetrics':
      return { cssVisualViewport: { clientWidth: 400, clientHeight: 300 } };
    case 'Accessibility.getPartialAXTree':
      return { nodes: [{ role: { value: 'button' }, name: { value: 'Buy now' } }] };
    default:
      return {};
  }
}

function fakeImage(width: number, height: number): EncodableImage {
  return {
    getSize: () => ({ width, height }),
    resize: ({ width: w, height: h }) => fakeImage(w, h),
    crop: (rect) => fakeImage(rect.width, rect.height),
    toJPEG: () => Buffer.from(`jpeg ${width}x${height}`),
    toPNG: () => Buffer.from('png'),
  };
}

/** `hold` runs before each CDP reply; awaiting or throwing there delays or fails that call. */
function fakeTarget(
  projectPath: string | null = project,
  hold: (method: string) => Promise<void> | void = () => undefined,
  capture: () => Promise<EncodableImage> = async () => fakeImage(800, 600),
) {
  const calls: Call[] = [];
  const listeners = new Set<BrowserCdpListener>();
  let gone: (() => void) | null = null;
  const giveBack = vi.fn();
  const takeControl = vi.fn(() => giveBack);
  const hiders = new Set<CaptureHider>();
  const focus = vi.fn();
  const target: PickTarget = {
    pageId: 'page-1',
    contentsId: 1,
    cdp: {
      send: async <T>(method: string, params: CdpParams = {}) => {
        calls.push({ method, params });
        await hold(method);
        const ids = params.backendNodeIds;
        const node = Number(params.backendNodeId ?? (Array.isArray(ids) ? ids[0] : 0));
        const asked = {
          node,
          inWorld: params.executionContextId !== undefined,
          objectId: String(params.objectId ?? ''),
          fn: String(params.functionDeclaration ?? ''),
          nodeId: Number(params.nodeId ?? 0),
        };
        // SAFETY: each canned reply has the protocol shape the caller names as T.
        return reply(method, asked) as T;
      },
      on: (fn) => {
        listeners.add(fn);
        return () => listeners.delete(fn);
      },
    },
    exclusive: (fn) => fn(),
    url: () => 'http://localhost:5173/',
    takeControl,
    watchGone: (fn) => {
      gone = fn;
      return () => {
        gone = null;
      };
    },
    capture,
    hideDuringCaptures: (hide) => {
      hiders.add(hide);
      return () => hiders.delete(hide);
    },
    projectPath,
    focus,
    watchPointer: () => () => undefined,
  };
  const emit = (method: string, params: Record<string, number> = {}) => {
    for (const fn of listeners) fn(method, params);
  };
  // The fake answers at once, so one macrotask lets a toggle and its outline finish.
  const click = async (backendNodeId: number) => {
    emit('Overlay.inspectNodeRequested', { backendNodeId });
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  return {
    target,
    calls,
    emit,
    click,
    settle,
    focus,
    giveBack,
    takeControl,
    hiders,
    navigate: () => gone?.(),
  };
}

const watching: Array<() => void> = [];

function watch(chatId: string) {
  const events: BrowserPickEvent[] = [];
  const stop = onPickState(chatId, (event) => events.push(event));
  watching.push(stop);
  const states = () => events.map((event) => event.state);
  const picked = () => events.flatMap((event) => event.picked ?? []);
  return { states, picked, stop };
}

// Keys that type no text arrive as rawKeyDown, as they do from a real keyboard.
const key = (name: string, held: { meta?: boolean } = {}) => ({
  type: name === 'Enter' ? 'keyDown' : 'rawKeyDown',
  key: name,
  meta: held.meta ?? false,
  control: false,
  alt: false,
});
const expressions = (calls: Call[]) =>
  calls.filter((call) => call.method === 'Runtime.evaluate').map((call) => call.params.expression);

const methods = (calls: Call[]) => calls.map((call) => call.method);
const lastIndex = (calls: Call[], method: string) => methods(calls).lastIndexOf(method);

function gate() {
  let open = (): void => undefined;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { opened, open };
}

afterEach(async () => {
  await finishPick('chat');
  for (const stop of watching.splice(0)) stop();
});

afterAll(() => {
  fs.rmSync(project, { recursive: true, force: true });
});

describe('element picker session', () => {
  it('turns on inspect mode with nothing drawn by Chromium, then toggles clicked elements', async () => {
    const page = fakeTarget();
    const { states } = watch('chat');
    await startPick('chat', page.target);
    expect(methods(page.calls).slice(0, 2)).toEqual(['DOM.enable', 'Overlay.enable']);
    // Inspect mode reports hovered nodes only once the document is bound.
    expect(lastIndex(page.calls, 'DOM.getDocument')).toBeLessThan(
      lastIndex(page.calls, 'Overlay.setInspectMode'),
    );
    expect(page.calls.at(-1)).toMatchObject({
      method: 'Overlay.setInspectMode',
      params: { mode: 'searchForNode', highlightConfig: { showInfo: false } },
    });
    expect(page.focus).toHaveBeenCalled();
    await page.click(7);
    await page.click(8);
    await page.click(7);
    expect(states().map((state) => state?.count ?? null)).toEqual([null, 0, 1, 2, 1]);
    const marks = page.calls.filter((call) => call.params.functionDeclaration === PICK_MARK);
    expect(marks.map((call) => call.params.arguments)).toEqual([
      [{ value: true }],
      [{ value: true }],
      [{ value: false }],
    ]);
  });

  it(`stops at ${MAX_PICKED} elements`, async () => {
    const page = fakeTarget();
    const { states } = watch('chat');
    await startPick('chat', page.target);
    for (let node = 1; node <= MAX_PICKED + 2; node++) await page.click(node);
    expect(states().at(-1)?.count).toBe(MAX_PICKED);
  });

  it('gathers a part when it is clicked and hands it over when picking ends', async () => {
    const page = fakeTarget();
    const watched = watch('chat');
    await startPick('chat', page.target);
    await page.click(7);
    expect(methods(page.calls)).toContain('DOM.getOuterHTML');
    expect(watched.picked()).toEqual([]);
    await finishPick('chat');
    const [picked, ...rest] = watched.picked();
    expect(rest).toEqual([]);
    expect(picked).toMatchObject({
      id: expect.stringMatching(/^[0-9a-f]{8}$/),
      label: 'Button “Buy now”',
      url: 'http://localhost:5173/',
      selector: 'main > button.buy',
      tag: 'button',
      text: 'Buy',
      rect: { x: 10, y: 20, width: 100, height: 40 },
      components: ['PricingCard', 'App'],
      styles: { color: 'rgb(255, 255, 255)', padding: '8px 16px' },
    });
    expect(picked?.styles).not.toHaveProperty('background-color');
    expect(picked?.outerHtml).toMatch(
      /^<page-content nonce="[0-9a-f]{16}" origin="http:\/\/localhost:5173" kind="snapshot">\n/,
    );
    expect(picked?.outerHtml.split('\n')[2]).toHaveLength(301);
    expect(picked?.cropDataUrl).toMatch(/^data:image\/jpeg;base64,/);
    expect(picked?.source).toEqual({ file: 'src/Card.tsx', line: 12, approximate: false });
  });

  it('drops the source when the chat has no folder', async () => {
    const page = fakeTarget(null);
    const watched = watch('chat');
    await startPick('chat', page.target);
    await page.click(7);
    await finishPick('chat');
    expect(watched.picked()[0]?.source).toBeNull();
  });

  it('selecting another page ends the pick, hands the page back and switches the domains off', async () => {
    const page = fakeTarget();
    const { states } = watch('chat');
    await startPick('chat', page.target);
    await finishPick('chat', 'page-1');
    expect(states().at(-1)).toMatchObject({ pageId: 'page-1' });
    await finishPick('chat', 'another-page');
    expect(states().at(-1)).toBeNull();
    expect(page.giveBack).toHaveBeenCalledTimes(1);
    expect(methods(page.calls).slice(-4)).toEqual([
      'Runtime.releaseObjectGroup',
      'Overlay.disable',
      'CSS.disable',
      'DOM.disable',
    ]);
  });

  it('keeps its outlines out of agent captures while picking, and stops once the pick ends', async () => {
    const page = fakeTarget();
    await startPick('chat', page.target);
    const [hide] = page.hiders;
    await hide?.(true);
    await hide?.(false);
    expect(expressions(page.calls).slice(-2)).toEqual([
      PICK_MARKS_HIDE(true),
      PICK_MARKS_HIDE(false),
    ]);
    await finishPick('chat');
    expect(page.hiders.size).toBe(0);
  });

  it('keeps exactly one pick live when starts overlap, and hands every page back', async () => {
    const pages = [fakeTarget(), fakeTarget(), fakeTarget()];
    const { states } = watch('chat');
    await startPick('chat', pages[0].target);
    await Promise.all([startPick('chat', pages[1].target), startPick('chat', pages[2].target)]);
    expect(states().at(-1)).toMatchObject({ pageId: 'page-1', count: 0 });
    await finishPick('chat');
    for (const page of pages) {
      expect(page.giveBack).toHaveBeenCalledTimes(page.takeControl.mock.calls.length);
      expect(lastIndex(page.calls, 'DOM.disable')).toBeGreaterThanOrEqual(
        lastIndex(page.calls, 'DOM.enable'),
      );
    }
    expect(pages[2].giveBack).toHaveBeenCalledTimes(1);
  });

  it('starts a new pick only after the previous one has handed over its parts', async () => {
    const page = fakeTarget();
    const { states, picked } = watch('chat');
    await startPick('chat', page.target);
    await page.click(7);
    const finished = finishPick('chat');
    await startPick('chat', page.target);
    await finished;
    expect(picked()).toHaveLength(1);
    const inspect = page.calls.filter((call) => call.method === 'Overlay.setInspectMode');
    expect(inspect.at(-1)?.params.mode).toBe('searchForNode');
    expect(states().at(-1)).toMatchObject({ count: 0 });
  });

  it('switches the domains off after enabling settles when a finish lands mid-way and it fails', async () => {
    const domEnable = gate();
    const page = fakeTarget(project, async (method) => {
      if (method === 'DOM.enable') await domEnable.opened;
      if (method === 'Page.createIsolatedWorld') throw new Error('page gone');
    });
    const started = startPick('chat', page.target);
    await vi.waitFor(() => expect(methods(page.calls)).toContain('DOM.enable'));
    const finished = finishPick('chat');
    await new Promise((resolve) => setTimeout(resolve, 0));
    domEnable.open();
    await expect(started).rejects.toThrow('page gone');
    await finished;
    expect(lastIndex(page.calls, 'Overlay.disable')).toBeGreaterThan(
      lastIndex(page.calls, 'Overlay.enable'),
    );
    expect(page.giveBack).toHaveBeenCalledTimes(1);
  });

  it('keeps what was picked when the page navigates away', async () => {
    const page = fakeTarget();
    const { states, picked } = watch('chat');
    await startPick('chat', page.target);
    await page.click(7);
    page.navigate();
    await vi.waitFor(() => expect(states().at(-1)).toBeNull());
    expect(picked()).toHaveLength(1);
    expect(page.giveBack).toHaveBeenCalled();
  });

  it('hands over parts from a pick that ended with no panel listening to the next one', async () => {
    const page = fakeTarget();
    await startPick('chat', page.target);
    await page.click(7);
    await finishPick('chat');
    const late = watch('chat');
    expect(late.picked()).toHaveLength(1);
    expect(watch('chat').picked()).toEqual([]);
  });

  it('labels the part under the pointer in plain words with its size', async () => {
    const page = fakeTarget();
    await startPick('chat', page.target);
    page.emit('Overlay.nodeHighlightRequested', { nodeId: 7 });
    await vi.waitFor(() =>
      expect(expressions(page.calls)).toContain(PICK_LABEL('Button “Buy now” · 100 × 40')),
    );
  });

  it('gives a part in another frame Chromium’s own box, and takes it away after', async () => {
    const page = fakeTarget();
    await startPick('chat', page.target);
    page.emit('Overlay.nodeHighlightRequested', { nodeId: FRAMED });
    await vi.waitFor(() => expect(expressions(page.calls)).toContain(PICK_UNHOVER));
    expect(page.calls.find((call) => call.method === 'Overlay.highlightNode')).toMatchObject({
      params: { nodeId: FRAMED },
    });
    page.emit('Overlay.nodeHighlightRequested', { nodeId: 7 });
    await vi.waitFor(() => expect(methods(page.calls)).toContain('Overlay.hideHighlight'));
  });

  it('takes the arrow keys, Enter and Esc from its own page only, and only while picking', async () => {
    const page = fakeTarget();
    const { states } = watch('chat');
    await startPick('chat', page.target);
    expect(pickKey('chat', 2, key('ArrowUp'))).toBe(false);
    expect(pickKey('chat', 1, key('a'))).toBe(false);
    expect(pickKey('chat', 1, key('ArrowUp', { meta: true }))).toBe(false);
    expect(pickKey('chat', 1, { ...key('ArrowUp'), type: 'keyUp' })).toBe(false);
    expect(pickKey('chat', 1, key('ArrowUp'))).toBe(true);
    await vi.waitFor(() => expect(expressions(page.calls)).toContain(PICK_STEP(true, null)));
    expect(pickKey('chat', 1, key('Escape'))).toBe(true);
    await vi.waitFor(() => expect(states().at(-1)).toBeNull());
    expect(pickKey('chat', 1, key('ArrowUp'))).toBe(false);
  });

  it('shows the outlines again when an agent capture ends during a click’s own capture', async () => {
    const shot = gate();
    const page = fakeTarget(project, undefined, async () => {
      await shot.opened;
      return fakeImage(800, 600);
    });
    await startPick('chat', page.target);
    const [hide] = page.hiders;
    await hide?.(true);
    page.emit('Overlay.inspectNodeRequested', { backendNodeId: 7 });
    await vi.waitFor(() => expect(methods(page.calls)).toContain('Page.getLayoutMetrics'));
    await hide?.(false);
    shot.open();
    await page.settle();
    const hiding = expressions(page.calls).filter((code) => String(code).includes('setHidden'));
    expect(hiding.at(-1)).toBe(PICK_MARKS_HIDE(false));
  });

  it('keeps a second Enter from the page while the picked parts are handed over', async () => {
    const shot = gate();
    const page = fakeTarget(project, undefined, async () => {
      await shot.opened;
      return fakeImage(800, 600);
    });
    const { picked } = watch('chat');
    await startPick('chat', page.target);
    page.emit('Overlay.inspectNodeRequested', { backendNodeId: 7 });
    expect(pickKey('chat', 1, key('Enter'))).toBe(true);
    expect(pickKey('chat', 1, key('Enter'))).toBe(true);
    shot.open();
    await vi.waitFor(() => expect(picked()).toHaveLength(1));
  });

  it('picks the part the arrow keys stepped to when its element is clicked', async () => {
    const page = fakeTarget();
    const { picked } = watch('chat');
    await startPick('chat', page.target);
    await page.click(8);
    await finishPick('chat');
    expect(picked()[0]).toMatchObject({ tag: 'section' });
    const marked = page.calls.filter(
      (call) => call.method === 'DOM.resolveNode' && call.params.backendNodeId === STEPPED,
    );
    expect(marked.length).toBeGreaterThan(0);
  });
});

describe('trimHtml', () => {
  it('keeps short markup and never ends inside a tag', () => {
    expect(trimHtml('<b>hi</b>')).toBe('<b>hi</b>');
    const html = `<p>${'a'.repeat(290)}<span class="price-tag">9</span></p>`;
    expect(trimHtml(html)).toBe(`<p>${'a'.repeat(290)}…`);
    const styled = `<div style="${'color: red; '.repeat(40)}">x</div>`;
    expect(trimHtml(styled)).toBe(`${styled.slice(0, 300)}…`);
  });
});

describe('cropRegion', () => {
  const viewport = { width: 400, height: 300 };

  it('scales CSS pixels to the capture, with a little page around the element', () => {
    const box = { x: 100, y: 50, width: 40, height: 20 };
    expect(cropRegion(box, viewport, { width: 800, height: 600 })).toEqual({
      x: 184,
      y: 84,
      width: 112,
      height: 72,
    });
  });

  it('clips to the viewport and is null when the element is off-screen or empty', () => {
    const image = { width: 400, height: 300 };
    expect(cropRegion({ x: 390, y: 290, width: 50, height: 50 }, viewport, image)).toEqual({
      x: 382,
      y: 282,
      width: 18,
      height: 18,
    });
    expect(cropRegion({ x: 10, y: 900, width: 50, height: 50 }, viewport, image)).toBeNull();
    expect(cropRegion({ x: 10, y: 10, width: 0, height: 50 }, viewport, image)).toBeNull();
  });
});
