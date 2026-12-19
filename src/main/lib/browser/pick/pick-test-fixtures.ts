import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { vi } from 'vitest';
import type { EncodableImage } from '../../chat-artifacts';
import type { CaptureHider } from '../control';
import type { BrowserCdpListener, CdpParams } from '../types';
import type { PickTarget } from './index';
import { PART_FACTS, PICK_TARGET } from './pick-marks';

export type Call = { method: string; params: CdpParams };
type Asked = {
  node: number;
  inWorld: boolean;
  objectId: string;
  fn: string;
  nodeId: number;
};

/** A node id the fake treats as inside another frame, out of reach of Frink's world. */
export const FRAMED = 99;
/** The part a click lands on after ↑ stepped out from the clicked element. */
export const STEPPED = 70;

export const project = fs.mkdtempSync(path.join(os.tmpdir(), 'frink-pick-'));
const cardFile = path.join(project, 'src', 'Card.tsx');
fs.mkdirSync(path.dirname(cardFile));
fs.writeFileSync(cardFile, 'export function Card() {}\n');

const BOX = { model: { border: [10, 20, 110, 20, 110, 60, 10, 60] } };

/** Canned answers for the CDP calls a pick makes; node 7 is a button, node 8 a heading. */
// Reason: one table of canned CDP replies, shared unchanged by the pick and edit tests.
// fallow-ignore-next-line complexity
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

export function fakeImage(width: number, height: number): EncodableImage {
  return {
    getSize: () => ({ width, height }),
    resize: ({ width: w, height: h }) => fakeImage(w, h),
    crop: (rect) => fakeImage(rect.width, rect.height),
    toJPEG: () => Buffer.from(`jpeg ${width}x${height}`),
    toPNG: () => Buffer.from('png'),
  };
}

/** `hold` runs before each CDP reply; awaiting or throwing there delays or fails that call.
 * `answer` replies first where it returns something, for calls a test cares about. */
export function fakeTarget(
  projectPath: string | null = project,
  hold: (method: string) => Promise<void> | void = () => undefined,
  capture: () => Promise<EncodableImage> = async () => fakeImage(800, 600),
  answer: (method: string, params: CdpParams) => CdpParams | undefined = () => undefined,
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
        return (answer(method, params) ?? reply(method, asked)) as T;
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
    captureSettled: async () => ({ image: fakeImage(800, 600), cssWidth: 400, cssHeight: 300 }),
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

/** Removes the made-up project folder the canned source paths point into. */
export function removeProject(): void {
  fs.rmSync(project, { recursive: true, force: true });
}
