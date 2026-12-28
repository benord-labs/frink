// Ported from openclaw (MIT, Copyright (c) 2026 OpenClaw Foundation), extensions/browser/src/browser/cdp-role-snapshot*.ts.
import { z } from 'zod';
import { hiddenFrameSite } from '../../../../../shared/lib/browser/origin';
import type { CdpValue } from '../../types';
import type { BrowserCdp } from '../cdp-session';
import { collectDomHints, type DomHints } from '../dom-hints';
import type { FrameOwner } from '../ref-table';

type AxValue = { value?: CdpValue };
export type AxNode = {
  nodeId: string;
  ignored?: boolean;
  role?: AxValue;
  name?: AxValue;
  value?: AxValue;
  properties?: Array<{ name: string; value: AxValue }>;
  childIds?: string[];
  parentId?: string;
  backendDOMNodeId?: number;
};

/** Where a frame's nodes live: its session, its same-process frame id, and its iframe chain. */
type FrameContext = { sessionId?: string; frameId?: string; owner?: FrameOwner };

export type FrameCapture = FrameContext & {
  nodes: AxNode[];
  hints: DomHints;
  /** Child frames by the backendNodeId of their <iframe> element; `otherSite` is not shown. */
  frames: Map<number, FrameCapture | { error: string } | { otherSite: string }>;
};

/** Whether another site's frame has a grant of its own; without one it is never read. */
export type MayReadFrame = (origin: string) => Promise<boolean>;

const AX_SCALAR = z.union([z.string(), z.number(), z.boolean()]);
const MAX_FRAME_DEPTH = 4;
/** Roles of the fields people type in. */
export const TEXT_INPUTS = new Set(['textbox', 'searchbox', 'spinbutton']);

export function axString(value: AxValue | undefined): string {
  const scalar = AX_SCALAR.safeParse(value?.value);
  return scalar.success ? String(scalar.data) : '';
}

/** `loaderId` names one document of the frame; navigating to another changes it. */
type FrameInfo = { id: string; url?: string; loaderId?: string };
type FrameTree = { frame: FrameInfo; childFrames?: FrameTree[] };

function findFrame(tree: FrameTree, frameId: string): FrameInfo | null {
  if (tree.frame.id === frameId) return tree.frame;
  const inChildren = (tree.childFrames ?? []).map((child) => findFrame(child, frameId));
  return inChildren.find((frame) => frame !== null) ?? null;
}

async function frameInfo(cdp: BrowserCdp, frameId: string, sessionId?: string) {
  const { frameTree } = await cdp.send<{ frameTree: FrameTree }>(
    'Page.getFrameTree',
    {},
    sessionId,
  );
  return findFrame(frameTree, frameId);
}

type ChildFrame = FrameCapture | { otherSite: string };

async function captureChildFrame(
  run: CaptureRun,
  parent: FrameContext,
  iframeBackendId: number,
  depth: number,
): Promise<ChildFrame> {
  const { cdp } = run;
  const { node } = await cdp.send<{ node: { frameId?: string } }>(
    'DOM.describeNode',
    { backendNodeId: iframeBackendId },
    parent.sessionId,
  );
  if (!node.frameId) throw new Error('the frame has no document');
  const outOfProcess = cdp.frameSessions.get(node.frameId);
  const session = outOfProcess ?? parent.sessionId;
  const checked = await frameInfo(cdp, node.frameId, session);
  if (!checked?.url) throw new Error('its address is unknown');
  const otherSite = await hiddenFrameSite(checked.url, cdp.topOrigin, run.mayReadFrame);
  if (otherSite) return { otherSite };
  const child: FrameContext = outOfProcess
    ? {
        sessionId: outOfProcess,
        owner: { backendNodeId: iframeBackendId, sessionId: parent.sessionId, owner: parent.owner },
      }
    : { sessionId: parent.sessionId, frameId: node.frameId, owner: parent.owner };
  const capture = await captureFrameAt(run, child, depth + 1);
  // The check covers only the document it saw; a frame that navigated meanwhile is not shown.
  const now = await frameInfo(cdp, node.frameId, session);
  if (now?.loaderId !== checked.loaderId || now?.url !== checked.url)
    throw new Error('it navigated while it was read');
  return capture;
}

/** One snapshot's reads: DOM hints once per session, and the frame grant check. */
type CaptureRun = {
  cdp: BrowserCdp;
  hints: Map<string, Promise<DomHints>>;
  mayReadFrame?: MayReadFrame;
};

async function captureFrameAt(
  run: CaptureRun,
  ctx: FrameContext,
  depth: number,
): Promise<FrameCapture> {
  const { cdp } = run;
  const sessionKey = ctx.sessionId ?? 'main';
  // One DOMSnapshot covers every same-process document of a session.
  let hintsPromise = run.hints.get(sessionKey);
  if (!hintsPromise) {
    hintsPromise = collectDomHints((m, p, s) => cdp.send(m, p, s), ctx.sessionId);
    run.hints.set(sessionKey, hintsPromise);
  }
  const [{ nodes }, hints] = await Promise.all([
    cdp.send<{ nodes: AxNode[] }>(
      'Accessibility.getFullAXTree',
      ctx.frameId ? { frameId: ctx.frameId } : {},
      ctx.sessionId,
    ),
    hintsPromise,
  ]);
  const frames: FrameCapture['frames'] = new Map();
  if (depth < MAX_FRAME_DEPTH) {
    for (const node of nodes) {
      const backendId = node.backendDOMNodeId;
      if (axString(node.role) !== 'Iframe' || !backendId || hints.overlay.has(backendId)) continue;
      const child = await captureChildFrame(run, ctx, backendId, depth).catch((error) => ({
        error: error instanceof Error ? error.message : String(error),
      }));
      frames.set(backendId, child);
    }
  }
  return { ...ctx, nodes, hints, frames };
}

export function countNodes(capture: FrameCapture): number {
  let total = capture.nodes.length;
  for (const child of capture.frames.values()) if ('nodes' in child) total += countNodes(child);
  return total;
}

/** Whether a frame shows a field for a secret; one hidden from view is in no accessibility tree. */
export function showsSecretField({ nodes, hints, frames }: FrameCapture): boolean {
  const isShown = nodes.some(
    ({ ignored, role, backendDOMNodeId: id }) =>
      !ignored && TEXT_INPUTS.has(axString(role)) && id && hints.byNode.get(id)?.secret,
  );
  return (
    isShown || [...frames.values()].some((child) => 'nodes' in child && showsSecretField(child))
  );
}

/** Reads a frame's accessibility tree and DOM hints, recursing into its iframes, retrying once
 * when the page commits a new document meanwhile. */
export async function captureStable(
  cdp: BrowserCdp,
  ctx: FrameContext,
  mayReadFrame?: MayReadFrame,
): Promise<FrameCapture> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const gen = cdp.navGen;
    const capture = await captureFrameAt({ cdp, hints: new Map(), mayReadFrame }, ctx, 0);
    if (cdp.navGen === gen) return capture;
  }
  throw new Error('The page kept navigating while it was read. Call browser_snapshot again.');
}
