import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import type { BrowserPickState } from '../../../../shared/types/browser';
import type { EncodableImage } from '../../chat-artifacts';
import type { CaptureHider } from '../control';
import type { BrowserCdpListener, CdpParams } from '../types';
import { cropRegion } from './crop';
import { trimHtml } from './element-details';
import {
  cancelPick,
  finishPick,
  MAX_PICKED,
  onPickState,
  type PickTarget,
  startPick,
} from './index';
import { PICK_MARKS_HIDE } from './pick-marks';

type Call = { method: string; params: CdpParams };
type Asked = { node: number; inWorld: boolean; objectId: string };

const project = fs.mkdtempSync(path.join(os.tmpdir(), 'frink-pick-'));
const cardFile = path.join(project, 'src', 'Card.tsx');
fs.mkdirSync(path.dirname(cardFile));
fs.writeFileSync(cardFile, 'export function Card() {}\n');

const BOX = { model: { border: [10, 20, 110, 20, 110, 60, 10, 60] } };

/** Canned answers for the CDP calls a pick makes; node 7 is a button, node 8 a heading. */
function reply(method: string, { node, inWorld, objectId }: Asked): CdpParams {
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
) {
  const calls: Call[] = [];
  const listeners = new Set<BrowserCdpListener>();
  let gone: (() => void) | null = null;
  const giveBack = vi.fn();
  const takeControl = vi.fn(() => giveBack);
  const hiders = new Set<CaptureHider>();
  const target: PickTarget = {
    pageId: 'page-1',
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
    capture: async () => fakeImage(800, 600),
    hideDuringCaptures: (hide) => {
      hiders.add(hide);
      return () => hiders.delete(hide);
    },
    projectPath,
  };
  const emit = (method: string, params: Record<string, number> = {}) => {
    for (const fn of listeners) fn(method, params);
  };
  // The fake answers at once, so one macrotask lets a toggle and its outline finish.
  const click = async (backendNodeId: number) => {
    emit('Overlay.inspectNodeRequested', { backendNodeId });
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  return { target, calls, emit, click, giveBack, takeControl, hiders, navigate: () => gone?.() };
}

function watch(chatId: string) {
  const states: Array<BrowserPickState | null> = [];
  const stop = onPickState(chatId, (state) => states.push(state));
  return { states, stop };
}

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
  await cancelPick('chat');
});

afterAll(() => {
  fs.rmSync(project, { recursive: true, force: true });
});

describe('element picker session', () => {
  it('turns on inspect mode and reports picking, then toggles clicked elements', async () => {
    const page = fakeTarget();
    const { states } = watch('chat');
    await startPick('chat', page.target);
    expect(methods(page.calls).slice(0, 2)).toEqual(['DOM.enable', 'Overlay.enable']);
    expect(page.calls.at(-1)).toMatchObject({
      method: 'Overlay.setInspectMode',
      params: { mode: 'searchForNode' },
    });
    await page.click(7);
    await page.click(8);
    await page.click(7);
    expect(states.map((state) => state?.count ?? null)).toEqual([null, 0, 1, 2, 1]);
    const marks = page.calls.filter((call) => call.method === 'Runtime.callFunctionOn');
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
    expect(states.at(-1)?.count).toBe(MAX_PICKED);
  });

  it('done returns each element with mapped source, capped HTML, key styles and a crop', async () => {
    const page = fakeTarget();
    await startPick('chat', page.target);
    await page.click(7);
    const [picked, ...rest] = await finishPick('chat');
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
    await startPick('chat', page.target);
    await page.click(7);
    const [picked] = await finishPick('chat');
    expect(picked?.source).toBeNull();
  });

  it('cancel (or selecting another page) hands the page back and switches the domains off', async () => {
    const page = fakeTarget();
    const { states } = watch('chat');
    await startPick('chat', page.target);
    await cancelPick('chat', 'page-1');
    expect(states.at(-1)).toMatchObject({ pageId: 'page-1' });
    await cancelPick('chat', 'another-page');
    expect(states.at(-1)).toBeNull();
    expect(page.giveBack).toHaveBeenCalledTimes(1);
    expect(methods(page.calls).slice(-4)).toEqual([
      'Runtime.releaseObjectGroup',
      'Overlay.disable',
      'CSS.disable',
      'DOM.disable',
    ]);
    expect(await finishPick('chat')).toEqual([]);
  });

  it('keeps its outlines out of agent captures while picking, and stops once the pick ends', async () => {
    const page = fakeTarget();
    await startPick('chat', page.target);
    const [hide] = page.hiders;
    await hide?.(true);
    await hide?.(false);
    const expressions = page.calls
      .filter((call) => call.method === 'Runtime.evaluate')
      .map((call) => call.params.expression);
    expect(expressions.slice(-2)).toEqual([PICK_MARKS_HIDE(true), PICK_MARKS_HIDE(false)]);
    await cancelPick('chat');
    expect(page.hiders.size).toBe(0);
  });

  it('keeps exactly one pick live when starts overlap, and hands every page back', async () => {
    const pages = [fakeTarget(), fakeTarget(), fakeTarget()];
    const { states } = watch('chat');
    await startPick('chat', pages[0].target);
    await Promise.all([startPick('chat', pages[1].target), startPick('chat', pages[2].target)]);
    expect(states.at(-1)).toMatchObject({ pageId: 'page-1', count: 0 });
    await cancelPick('chat');
    for (const page of pages) {
      expect(page.giveBack).toHaveBeenCalledTimes(page.takeControl.mock.calls.length);
      expect(lastIndex(page.calls, 'DOM.disable')).toBeGreaterThanOrEqual(
        lastIndex(page.calls, 'DOM.enable'),
      );
    }
    expect(pages[2].giveBack).toHaveBeenCalledTimes(1);
  });

  it('starts a new pick only after the previous one has finished collecting', async () => {
    const page = fakeTarget();
    const { states } = watch('chat');
    await startPick('chat', page.target);
    await page.click(7);
    const finished = finishPick('chat');
    await startPick('chat', page.target);
    expect(await finished).toHaveLength(1);
    const inspect = page.calls.filter((call) => call.method === 'Overlay.setInspectMode');
    expect(inspect.at(-1)?.params.mode).toBe('searchForNode');
    expect(states.at(-1)).toMatchObject({ count: 0 });
  });

  it('switches the domains off after enabling settles when a cancel lands mid-way and it fails', async () => {
    const domEnable = gate();
    const page = fakeTarget(project, async (method) => {
      if (method === 'DOM.enable') await domEnable.opened;
      if (method === 'Page.createIsolatedWorld') throw new Error('page gone');
    });
    const started = startPick('chat', page.target);
    await vi.waitFor(() => expect(methods(page.calls)).toContain('DOM.enable'));
    const cancelled = cancelPick('chat');
    await new Promise((resolve) => setTimeout(resolve, 0));
    domEnable.open();
    await expect(started).rejects.toThrow('page gone');
    await cancelled;
    expect(lastIndex(page.calls, 'Overlay.disable')).toBeGreaterThan(
      lastIndex(page.calls, 'Overlay.enable'),
    );
    expect(page.giveBack).toHaveBeenCalledTimes(1);
  });

  it('ends when the page navigates or Esc is pressed in it', async () => {
    const first = fakeTarget();
    const { states } = watch('chat');
    await startPick('chat', first.target);
    first.navigate();
    await vi.waitFor(() => expect(states.at(-1)).toBeNull());
    const second = fakeTarget();
    await startPick('chat', second.target);
    second.emit('Overlay.inspectModeCanceled');
    await vi.waitFor(() => expect(states.at(-1)).toBeNull());
    expect(second.giveBack).toHaveBeenCalled();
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
