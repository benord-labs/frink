import { setTimeout as sleep } from 'node:timers/promises';
import type { ViewRect } from '../../../../shared/types/browser';
import { type BrowserCdp, CdpProtocolError } from './cdp-session';
import { type FrameOwner, StaleRefError } from './ref-table';

/** ref (preferred), a CSS selector in the main frame, or viewport x and y. */
export type ActTarget = { ref?: string; selector?: string; x?: number; y?: number };

export type ResolvedNode = {
  backendNodeId: number;
  sessionId?: string;
  owner?: FrameOwner;
  /** How results name it, e.g. `e5 button "Save"`. */
  label: string;
  ref?: string;
};

export type ResolvedPoint = {
  /** Main-frame viewport CSS px, where Input events go. */
  x: number;
  y: number;
  node: ResolvedNode | null;
  /** The element's content box in the same coordinates; null for an x,y target. */
  box: ViewRect | null;
  label: string;
};

/** A check that may pass a moment later: not visible, still moving, covered, disabled, missing. */
class NotActionableError extends Error {
  constructor(label: string, reason: string) {
    super(`${label} ${reason}`);
    this.name = 'NotActionableError';
  }
}

// Two animation frames, capped at 100 ms: rAF never fires in a throttled hidden page.
const FRAME_WAIT =
  'new Promise(r=>{requestAnimationFrame(()=>requestAnimationFrame(()=>r(1)));setTimeout(()=>r(0),100)})';

export async function waitFrame(cdp: BrowserCdp, sessionId?: string): Promise<void> {
  await cdp
    .send(
      'Runtime.evaluate',
      { expression: FRAME_WAIT, awaitPromise: true, returnByValue: true },
      sessionId,
      1_000,
    )
    .catch(() => undefined);
}

const RETRY_DELAYS_MS = [0, 50, 100, 250, 500];
const DEFAULT_TIMEOUT_MS = 5_000;
const GONE = /No node|detached|not found|(Cannot|Could not) find|does not belong to the document/i;
// Chromium's DOM.querySelector reply when the selector does not parse.
const BAD_SELECTOR = /^DOM Error while querying$/;

/** Chromium's own "that node is gone" replies; other errors can quote page text. */
function isGone(error: Error): boolean {
  return error instanceof CdpProtocolError && GONE.test(error.message);
}

// Frame-local hit test at the element's centre; elementFromPoint stays right after scrolling.
const HIT_TEST = `function(){if(this.disabled||this.getAttribute("aria-disabled")==="true")return "is disabled";const r=this.getBoundingClientRect(),root=this.getRootNode(),h=(root.elementFromPoint?root:document).elementFromPoint(r.x+r.width/2,r.y+r.height/2);return !h||this===h||this.contains(h)||h.contains(this)?"ok":"is covered by <"+h.tagName.toLowerCase()+(h.id?"#"+h.id:"")+">"}`;

export function targetLabel(target: ActTarget, node?: ResolvedNode | null): string {
  if (node) return node.label;
  if (target.ref) return target.ref;
  if (target.selector) return JSON.stringify(target.selector);
  return `(${target.x}, ${target.y})`;
}

async function selectorNode(cdp: BrowserCdp, selector: string): Promise<ResolvedNode> {
  const { root } = await cdp.send<{ root: { nodeId: number } }>('DOM.getDocument', { depth: 0 });
  const { nodeId } = await cdp
    .send<{ nodeId: number }>('DOM.querySelector', { nodeId: root.nodeId, selector })
    .catch((error) => {
      if (!(error instanceof CdpProtocolError) || !BAD_SELECTOR.test(error.message)) throw error;
      throw new Error(`${JSON.stringify(selector)} is not a valid CSS selector`);
    });
  if (!nodeId) throw new NotActionableError(JSON.stringify(selector), 'matches no element');
  const { node } = await cdp.send<{ node: { backendNodeId: number } }>('DOM.describeNode', {
    nodeId,
  });
  return { backendNodeId: node.backendNodeId, label: JSON.stringify(selector) };
}

/** The node a ref or selector names, without any checks; null for an x,y target. */
export async function resolveNode(
  cdp: BrowserCdp,
  target: ActTarget,
): Promise<ResolvedNode | null> {
  if (target.ref) {
    const entry = cdp.refs.resolve(target.ref);
    return {
      backendNodeId: entry.backendNodeId,
      sessionId: entry.sessionId,
      owner: entry.owner,
      ref: entry.ref,
      label: `${entry.ref} ${entry.role}${entry.name ? ` ${JSON.stringify(entry.name)}` : ''}`,
    };
  }
  return target.selector ? selectorNode(cdp, target.selector) : null;
}

/** A JS handle for the node, in its own frame's session. */
export async function objectIdFor(cdp: BrowserCdp, node: ResolvedNode): Promise<string> {
  const { object } = await cdp.send<{ object: { objectId: string } }>(
    'DOM.resolveNode',
    { backendNodeId: node.backendNodeId },
    node.sessionId,
  );
  return object.objectId;
}

async function contentQuad(cdp: BrowserCdp, node: ResolvedNode): Promise<number[] | null> {
  const reply = await cdp
    .send<{ quads: number[][] }>(
      'DOM.getContentQuads',
      { backendNodeId: node.backendNodeId },
      node.sessionId,
    )
    .catch((error) => {
      if (error instanceof CdpProtocolError && /content quads/i.test(error.message))
        return { quads: [] };
      throw error;
    });
  return reply.quads[0] ?? null;
}

/** Offset of out-of-process iframes, walking up to the main frame. */
async function frameOffset(
  cdp: BrowserCdp,
  owner: FrameOwner | undefined,
): Promise<{ x: number; y: number }> {
  const offset = { x: 0, y: 0 };
  for (let o = owner; o; o = o.owner) {
    const { model } = await cdp.send<{ model: { content: number[] } }>(
      'DOM.getBoxModel',
      { backendNodeId: o.backendNodeId },
      o.sessionId,
    );
    offset.x += model.content[0];
    offset.y += model.content[1];
  }
  return offset;
}

/** The bounding box of a CDP quad: four x,y corner points. */
export function quadBox(quad: number[]): ViewRect {
  const xs = [quad[0], quad[2], quad[4], quad[6]];
  const ys = [quad[1], quad[3], quad[5], quad[7]];
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
}

async function attemptPoint(
  cdp: BrowserCdp,
  node: ResolvedNode,
  hitTest: boolean,
): Promise<ResolvedPoint> {
  await cdp.send(
    'DOM.scrollIntoViewIfNeeded',
    { backendNodeId: node.backendNodeId },
    node.sessionId,
  );
  const first = await contentQuad(cdp, node);
  await waitFrame(cdp, node.sessionId);
  const quad = await contentQuad(cdp, node);
  if (!quad) throw new NotActionableError(node.label, 'is not visible');
  if (JSON.stringify(first) !== JSON.stringify(quad))
    throw new NotActionableError(node.label, 'is still moving');
  if (hitTest) {
    const { result } = await cdp.send<{ result: { value?: string } }>(
      'Runtime.callFunctionOn',
      {
        objectId: await objectIdFor(cdp, node),
        functionDeclaration: HIT_TEST,
        returnByValue: true,
      },
      node.sessionId,
    );
    if (result.value !== 'ok')
      throw new NotActionableError(node.label, result.value ?? 'cannot be checked');
  }
  const offset = await frameOffset(cdp, node.owner);
  const box = quadBox(quad);
  box.x += offset.x;
  box.y += offset.y;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2, node, box, label: node.label };
}

type PointOptions = { timeoutMs?: number; signal?: AbortSignal; hitTest?: boolean };

/**
 * Scrolls the target into view and waits until it is visible, still, enabled and not covered,
 * retrying those checks until the timeout. Never dispatches anything itself.
 */
export async function resolvePoint(
  cdp: BrowserCdp,
  target: ActTarget,
  opts: PointOptions = {},
): Promise<ResolvedPoint> {
  if (target.x !== undefined && target.y !== undefined) {
    return { x: target.x, y: target.y, node: null, box: null, label: targetLabel(target) };
  }
  const deadline = Date.now() + (opts.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  for (let attempt = 0; ; attempt += 1) {
    const pause = RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)];
    await sleep(Math.min(pause, Math.max(0, deadline - Date.now())), undefined, {
      signal: opts.signal,
    });
    try {
      return await attemptTarget(cdp, target, opts.hitTest ?? true);
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      throwUnlessRetryable(error, target, deadline);
    }
  }
}

async function attemptTarget(
  cdp: BrowserCdp,
  target: ActTarget,
  hitTest: boolean,
): Promise<ResolvedPoint> {
  const node = await resolveNode(cdp, target);
  if (!node) throw new Error('Pass ref, selector, or x and y.');
  return attemptPoint(cdp, node, hitTest);
}

/** A vanished ref is stale for good; checks that may pass later are retried until the deadline. */
function throwUnlessRetryable(error: Error, target: ActTarget, deadline: number): void {
  const gone = isGone(error);
  if (gone && target.ref)
    throw new StaleRefError(target.ref, 'the element is no longer on the page');
  if (!(error instanceof NotActionableError || gone) || Date.now() >= deadline) throw error;
}

/** Whether a ref or selector is on the page and has a visible box right now. */
export async function isTargetVisible(cdp: BrowserCdp, target: ActTarget): Promise<boolean> {
  try {
    const node = await resolveNode(cdp, target);
    return Boolean(node && (await contentQuad(cdp, node)));
  } catch (error) {
    if (error instanceof StaleRefError || error instanceof NotActionableError) return false;
    if (error instanceof Error && isGone(error)) return false;
    throw error;
  }
}
